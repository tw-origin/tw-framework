import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { auditPluginSource, auditPluginNeeds, collectPluginUsage } from "../apps/cli/tw/commands/plugin.ts";

// tw plugin audit: a static review of the enabled plugins' source.

const CLI = join(import.meta.dir, "..", "apps", "cli", "tw", "bin.ts");

const RISKY = `export default {
  name: "risky",
  version: "1.0.0",
  setup(api) {
    const key = process.env.API_TOKEN;
    eval("1 + 1");
    fetch("https://example.com");
    api.registerRoute("GET", "/open", () => "hi");
  },
};
`;

function project(plugins: Record<string, string>, listed: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "tw-audit-"));
  mkdirSync(join(dir, "home"), { recursive: true });
  mkdirSync(join(dir, "plugins"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
  writeFileSync(join(dir, "home", "page.tw"), 'page { title "t" render static }\n\nh1 "hi"\n');
  for (const [name, body] of Object.entries(plugins)) writeFileSync(join(dir, "plugins", name), body);
  writeFileSync(join(dir, "tw.config.ts"), `export default { plugins: [${listed.map((l) => JSON.stringify(l)).join(", ")}] };\n`);
  return dir;
}

const run = (dir: string, args: string[]) =>
  spawnSync("bun", [CLI, "plugin", ...args], { cwd: dir, encoding: "utf-8" });

describe("auditPluginSource", () => {
  const findings = auditPluginSource(RISKY, "plugins/risky.js");

  test("eval is HIGH, env/fetch/route are MEDIUM, each with a line", () => {
    const byCat = (c: string) => findings.find((f) => f.category === c);
    expect(byCat("eval")?.severity).toBe("HIGH");
    expect(byCat("eval")?.line).toBe(6);
    expect(byCat("env")?.severity).toBe("MEDIUM");
    expect(byCat("network")?.severity).toBe("MEDIUM");
    expect(byCat("route")?.severity).toBe("MEDIUM");
    expect(byCat("route")?.message).toContain("/open");
  });

  test("a private route is not flagged", () => {
    const out = auditPluginSource('api.registerRoute("GET", "/__private", () => 1);\n', "p.js");
    expect(out.some((f) => f.category === "route")).toBe(false);
  });

  test("the path is the second argument, not the method", () => {
    const open = auditPluginSource('api.registerRoute("POST", "/admin/secret", h);\n', "p.js");
    expect(open.find((f) => f.category === "route")?.message).toContain("/admin/secret");
    expect(open.find((f) => f.category === "route")?.message).not.toContain("POST");
    const priv = auditPluginSource('api.registerRoute("GET", "/__stats", h);\n', "p.js");
    expect(priv.some((f) => f.category === "route")).toBe(false);
  });

  test("a route in the plugin's routes array is checked too", () => {
    const out = auditPluginSource('routes: [{ method: "GET", path: "/open", handler }],\n', "p.js");
    expect(out.find((f) => f.category === "route")?.message).toContain("/open");
    const priv = auditPluginSource('routes: [{ method: "GET", path: "/__stats", handler }],\n', "p.js");
    expect(priv.some((f) => f.category === "route")).toBe(false);
  });

  test("a route path that is not a literal is flagged for a look", () => {
    const out = auditPluginSource('api.registerRoute("GET", somePath, h);\n', "p.js");
    expect(out.find((f) => f.category === "route")?.message).toContain("not a literal");
  });

  test("a comment line is not a finding", () => {
    const out = auditPluginSource("// eval( is mentioned here\n", "p.js");
    expect(out.length).toBe(0);
  });
});

describe("tw plugin audit", () => {
  test("reports findings and exits 0 by default", () => {
    const dir = project({ "risky.js": RISKY }, ["risky"]);
    const r = run(dir, ["audit"]);
    rmSync(dir, { recursive: true, force: true });
    const out = (r.stdout ?? "") + (r.stderr ?? "");
    expect(r.status).toBe(0);
    expect(out).toContain("HIGH");
    expect(out).toContain("eval");
    expect(out).toContain("audited:");
  }, 60000);

  test("--strict exits 1 when a HIGH finding is present", () => {
    const dir = project({ "risky.js": RISKY }, ["risky"]);
    const r = run(dir, ["audit", "--strict"]);
    rmSync(dir, { recursive: true, force: true });
    expect(r.status).toBe(1);
  }, 60000);

  test("an unlisted file is a warning only, even with --strict", () => {
    const clean = 'export default { name: "clean", version: "1.0.0", setup() {} };\n';
    const dir = project({ "clean.js": clean, "unlisted.js": clean }, ["clean"]);
    const r = run(dir, ["audit", "--strict"]);
    rmSync(dir, { recursive: true, force: true });
    const out = (r.stdout ?? "") + (r.stderr ?? "");
    expect(r.status).toBe(0);
    expect(out).toContain("not listed in tw.config.ts");
    expect(out).toContain("unlisted");
  }, 60000);

  test("no enabled plugins says so and exits 0", () => {
    const dir = project({}, []);
    const r = run(dir, ["audit", "--strict"]);
    rmSync(dir, { recursive: true, force: true });
    expect(r.status).toBe(0);
    expect((r.stdout ?? "") + (r.stderr ?? "")).toContain("no plugins enabled");
  }, 60000);

  test("tw plugin list shows a .js plugin", () => {
    const clean = 'export default { name: "clean", version: "1.0.0", setup() {} };\n';
    const dir = project({ "clean.js": clean }, ["clean"]);
    const r = run(dir, ["list"]);
    rmSync(dir, { recursive: true, force: true });
    const out = (r.stdout ?? "") + (r.stderr ?? "");
    expect(out).toContain("clean");
    expect(out).not.toContain("clean.js");
  }, 60000);
});

describe("hosts and routes in a plugin source", () => {
  test("a host is read from new URL(...) and from a hostname option", () => {
    const src = 'const u = new URL("https://api.example.com/v1");\nhttp.request({ hostname: "api.example.com", path: "/x" });\n';
    const out = auditPluginNeeds(src, ["net:api.example.com"], "p.js");
    expect(out.some((f) => f.message.includes("declared but not used"))).toBe(false);
  });

  test("a path: option in an http request is not a route", () => {
    const src = 'http.request({ hostname: "api.example.com", path: "/x" });\n';
    const out = auditPluginNeeds(src, ["net:api.example.com"], "p.js");
    expect(out.some((f) => f.message.includes("registers route"))).toBe(false);
  });

  test("http.get / https.get / http.request literal URLs give a host", () => {
    const src = 'http.get("https://a.example.com/x");\nhttps.get("https://b.example.com/y");\nhttp.request("https://c.example.com/z");\n';
    const out = auditPluginNeeds(src, ["net:a.example.com", "net:b.example.com", "net:c.example.com"], "p.js");
    expect(out.some((f) => f.message.includes("declared but not used"))).toBe(false);
  });

  test("a routes entry still counts as a route", () => {
    const src = 'routes: [{ method: "GET", path: "/open", handler }],\n';
    const out = auditPluginNeeds(src, [], "p.js");
    expect(out.some((f) => f.message.includes("registers route /open"))).toBe(true);
  });
});

describe("the scan reads code, not strings", () => {
  test("eval( inside a string is not a finding", () => {
    const out = auditPluginSource('const doc = "never use eval( here";\n', "p.js");
    expect(out.some((f) => f.category === "eval")).toBe(false);
  });

  test("a block comment mentioning eval( is not a finding", () => {
    const out = auditPluginSource("/* eval( x */\n", "p.js");
    expect(out.some((f) => f.category === "eval")).toBe(false);
  });

  test("a URL inside a template string gives no host", () => {
    const src = 'const t = `fetch("https://api.example.com")`;\n';
    expect(collectPluginUsage(src).hosts.length).toBe(0);
    expect(auditPluginSource(src, "p.js").some((f) => f.category === "network")).toBe(false);
  });

  test("real code on the same line still reports its own line number", () => {
    const src = 'const a = "eval(";\n\neval("1");\n';
    const hit = auditPluginSource(src, "p.js").find((f) => f.category === "eval");
    expect(hit?.line).toBe(3);
  });

  test("a literal URL in real code still gives the host", () => {
    const src = 'fetch("https://api.example.com/x");\n';
    expect(collectPluginUsage(src).hosts[0]?.host).toBe("api.example.com");
  });
});
