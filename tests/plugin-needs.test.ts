import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { loadPlugins, parseNeed } from "@tw/plugins";
import { auditPluginNeeds, extractNeeds } from "../apps/cli/tw/commands/plugin.ts";

// `needs` is a declaration: what the plugin says it needs, checked against
// what its source actually does.

function mkApp(body: string) {
  const dir = mkdtempSync(join(tmpdir(), "tw-needs-"));
  mkdirSync(join(dir, "plugins"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
  writeFileSync(join(dir, "plugins", "p.js"), body);
  return dir;
}

function logger() {
  const warn: string[] = [];
  return { warn, l: { warn: (m: string) => warn.push(m), log: () => {}, error: () => {} } };
}

const plugin = (needs: string[]) =>
  `export default { name: "p", version: "1.0.0", needs: ${JSON.stringify(needs)}, setup() {} };\n`;

describe("parseNeed", () => {
  test("the four kinds parse", () => {
    expect(parseNeed("env:DB_URL")).toEqual({ kind: "env", value: "DB_URL" });
    expect(parseNeed("net:api.example.com")).toEqual({ kind: "net", value: "api.example.com" });
    expect(parseNeed("fs:write")).toEqual({ kind: "fs", value: "write" });
    expect(parseNeed("route:/__stats")).toEqual({ kind: "route", value: "/__stats" });
  });

  test("an unknown prefix or a bad fs value is not a need", () => {
    expect(parseNeed("bogus:x")).toBeNull();
    expect(parseNeed("fs:delete")).toBeNull();
    expect(parseNeed("env:")).toBeNull();
    expect(parseNeed("nocolon")).toBeNull();
  });
});

describe("loadPlugins: a declared env that is not set warns", () => {
  test("missing env warns, and does not fail the load", async () => {
    const dir = mkApp(plugin(["env:TW_TEST_MISSING_VAR"]));
    const lg = logger();
    const pm: any = await loadPlugins(dir, { plugins: ["p"] }, lg.l);
    rmSync(dir, { recursive: true, force: true });
    expect(pm.size()).toBe(1);
    expect(lg.warn.join("\n")).toContain("needs env TW_TEST_MISSING_VAR -- it is not set");
  });

  test("a set env does not warn", async () => {
    process.env.TW_TEST_SET_VAR = "1";
    const dir = mkApp(plugin(["env:TW_TEST_SET_VAR"]));
    const lg = logger();
    await loadPlugins(dir, { plugins: ["p"] }, lg.l);
    rmSync(dir, { recursive: true, force: true });
    delete process.env.TW_TEST_SET_VAR;
    expect(lg.warn.join("\n")).not.toContain("TW_TEST_SET_VAR");
  });

  test("an unknown prefix warns at load", async () => {
    const dir = mkApp(plugin(["bogus:x"]));
    const lg = logger();
    await loadPlugins(dir, { plugins: ["p"] }, lg.l);
    rmSync(dir, { recursive: true, force: true });
    expect(lg.warn.join("\n")).toContain('unknown need "bogus:x"');
  });

  test("a plugin with no needs warns about nothing", async () => {
    const dir = mkApp('export default { name: "p", version: "1.0.0", setup() {} };\n');
    const lg = logger();
    await loadPlugins(dir, { plugins: ["p"] }, lg.l);
    rmSync(dir, { recursive: true, force: true });
    expect(lg.warn.join("\n")).toBe("");
  });
});

describe("audit cross-checks the declaration against the source", () => {
  const SRC = `export default {
  name: "p",
  needs: ["env:DB_URL", "route:/__stats"],
  setup(api) {
    const a = process.env.DB_URL;
    const b = process.env.SECRET;
    fetch("https://api.example.com/v1");
    api.registerRoute("GET", "/__stats", () => 1);
    api.registerRoute("GET", "/open", () => 2);
  },
};
`;

  test("extractNeeds reads the literal", () => {
    expect(extractNeeds(SRC)).toEqual(["env:DB_URL", "route:/__stats"]);
  });

  test("undeclared env, route and net are MEDIUM", () => {
    const out = auditPluginNeeds(SRC, extractNeeds(SRC), "p.js");
    const msgs = out.map((f) => f.message).join("\n");
    expect(msgs).toContain("uses env SECRET but needs does not declare it");
    expect(msgs).toContain("registers route /open but needs does not declare it");
    expect(msgs).toContain("calls api.example.com but needs does not declare it");
    expect(out.filter((f) => f.severity === "MEDIUM").length).toBe(3);
  });

  test("a declared and used need produces no finding", () => {
    const out = auditPluginNeeds(SRC, extractNeeds(SRC), "p.js");
    expect(out.some((f) => f.message.includes("DB_URL") && f.message.includes("does not declare"))).toBe(false);
    expect(out.some((f) => f.message.includes("route:/__stats"))).toBe(false);
  });

  test("a declared need the source never uses is LOW", () => {
    const out = auditPluginNeeds(SRC, [...extractNeeds(SRC), "fs:write"], "p.js");
    const low = out.find((f) => f.message.includes("declared but not used"));
    expect(low?.severity).toBe("LOW");
    expect(low?.message).toContain("fs:write");
  });

  test("a network call with a variable URL is flagged as an unknown host", () => {
    const out = auditPluginNeeds('fetch(url);\n', [], "p.js");
    expect(out.some((f) => f.message.includes("not a literal"))).toBe(true);
  });
});

describe("tw plugin audit shows the declared needs", () => {
  test("the needs line is printed", () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-needs-cli-"));
    mkdirSync(join(dir, "home"), { recursive: true });
    mkdirSync(join(dir, "plugins"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
    writeFileSync(join(dir, "home", "page.tw"), 'page { title "t" render static }\n\nh1 "hi"\n');
    writeFileSync(join(dir, "plugins", "p.js"), plugin(["env:TW_TEST_CLI_VAR"]));
    writeFileSync(join(dir, "tw.config.ts"), 'export default { plugins: ["p"] };\n');
    const r = spawnSync("bun", [join(import.meta.dir, "..", "apps", "cli", "tw", "bin.ts"), "plugin", "audit"], {
      cwd: dir,
      encoding: "utf-8",
    });
    rmSync(dir, { recursive: true, force: true });
    const out = (r.stdout ?? "") + (r.stderr ?? "");
    expect(out).toContain("needs: env:TW_TEST_CLI_VAR");
    expect(out).toContain("needs env TW_TEST_CLI_VAR -- it is not set");
  }, 60000);
});
