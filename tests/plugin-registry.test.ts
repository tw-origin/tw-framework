import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPlugins } from "@tw/plugins";

// The plugins array in tw.config.ts is the only switch. A file in plugins/
// that is not named there is reported, not loaded.

function mkApp(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "tw-registry-"));
  mkdirSync(join(dir, "plugins"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, "plugins", name), body);
  return dir;
}

const plugin = (name: string) =>
  `export default { name: ${JSON.stringify(name)}, version: "1.0.0", setup() {} };\n`;

function logger() {
  const warn: string[] = [];
  const log: string[] = [];
  return { warn, log, l: { warn: (m: string) => warn.push(m), log: (m: string) => log.push(m), error: () => {} } };
}

describe("the plugins array is the only switch", () => {
  test("files in plugins/ with no registry entry load nothing, and are named", async () => {
    const dir = mkApp({ "alpha.js": plugin("alpha"), "beta.js": plugin("beta") });
    const lg = logger();
    const pm: any = await loadPlugins(dir, {}, lg.l);
    rmSync(dir, { recursive: true, force: true });
    expect(pm.size()).toBe(0);
    const text = lg.warn.join("\n");
    expect(text).toContain("alpha");
    expect(text).toContain("beta");
    expect(text).toContain("not listed in tw.config.ts");
  });

  test("a registered plugin loads, an unregistered neighbour does not", async () => {
    const dir = mkApp({ "alpha.js": plugin("alpha"), "beta.js": plugin("beta") });
    const lg = logger();
    const pm: any = await loadPlugins(dir, { plugins: ["alpha"] }, lg.l);
    rmSync(dir, { recursive: true, force: true });
    expect(pm.size()).toBe(1);
    expect(pm.list()[0].name).toBe("alpha");
    const text = lg.warn.join("\n");
    expect(text).toContain("beta");
    expect(text).not.toContain("alpha,");
  });

  test("a name that is listed but has no file is reported as not found", async () => {
    const dir = mkApp({});
    const lg = logger();
    const pm: any = await loadPlugins(dir, { plugins: ["ghost"] }, lg.l);
    rmSync(dir, { recursive: true, force: true });
    expect(pm.size()).toBe(0);
    expect(lg.warn.join("\n")).toContain("ghost");
    expect(lg.log.join("\n")).toContain("not found");
  });

  test("the summary line says who loaded and who did not", async () => {
    const dir = mkApp({ "alpha.js": plugin("alpha"), "beta.js": plugin("beta") });
    const lg = logger();
    await loadPlugins(dir, { plugins: ["alpha", "ghost"] }, lg.l);
    rmSync(dir, { recursive: true, force: true });
    const line = lg.log.find((l) => l.includes("Plugins:")) ?? "";
    expect(line).toContain("loaded alpha");
    expect(line).toContain("beta (not in tw.config.ts)");
    expect(line).toContain("ghost (not found)");
  });

  test("a normal registry loads as before", async () => {
    const dir = mkApp({ "alpha.js": plugin("alpha") });
    const pm: any = await loadPlugins(dir, { plugins: ["alpha"] });
    rmSync(dir, { recursive: true, force: true });
    expect(pm.size()).toBe(1);
  });
});
