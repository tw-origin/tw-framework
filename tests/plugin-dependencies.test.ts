import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPlugins, PluginDependencyError } from "../packages/plugins/tw/index.ts";

// A plugin can name the plugins it needs: `dependencies: ["b"]` means plugin b
// has to be enabled, and it is set up before the plugin that needs it.

function project(plugins: Record<string, string>, config?: any) {
  const dir = mkdtempSync(join(tmpdir(), "tw-pdep-"));
  mkdirSync(join(dir, "plugins"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
  for (const [name, body] of Object.entries(plugins)) writeFileSync(join(dir, "plugins", name + ".js"), body);
  return { dir, config };
}

const plugin = (name: string, deps: string[] | undefined, order: string[]) =>
  `import { writeFileSync } from "node:fs";
export default {
  name: ${JSON.stringify(name)},
  version: "1.0.0",${deps ? `\n  dependencies: ${JSON.stringify(deps)},` : ""}
  setup() { writeFileSync(${JSON.stringify(order.join(""))}, "x"); },
};
`;

describe("plugin dependencies", () => {
  test("a dependency is set up before the plugin that needs it", async () => {
    const order: string[] = [];
    const a = `import { writeFileSync } from "node:fs";
export default { name: "a", version: "1.0.0", dependencies: ["b"],
  setup() { writeFileSync(${JSON.stringify(join(tmpdir(), "tw-pdep-order-a.txt"))}, "a"); } };`;
    const b = `import { writeFileSync } from "node:fs";
export default { name: "b", version: "1.0.0",
  setup() { writeFileSync(${JSON.stringify(join(tmpdir(), "tw-pdep-order-b.txt"))}, "b"); } };`;
    const { dir } = project({ a, b });
    // config lists a first, but b is a dependency so it must come first
    const pm: any = await loadPlugins(dir, { plugins: ["a", "b"] });
    const names = [...(pm.plugins?.keys?.() ?? [])];
    rmSync(dir, { recursive: true, force: true });
    expect(names.length).toBe(2);
    expect(names.indexOf("b")).toBeLessThan(names.indexOf("a"));
    void order;
  });

  test("a missing dependency is a hard error naming both plugins", async () => {
    const a = `export default { name: "a", version: "1.0.0", dependencies: ["b"], setup() {} };`;
    const { dir } = project({ a });
    let err: any = null;
    try {
      await loadPlugins(dir, { plugins: ["a"] });
    } catch (e) {
      err = e;
    }
    rmSync(dir, { recursive: true, force: true });
    expect(err).toBeInstanceOf(PluginDependencyError);
    expect(String(err.message)).toContain("a");
    expect(String(err.message)).toContain("b");
  });

  test("a cycle is reported with the chain", async () => {
    const a = `export default { name: "a", version: "1.0.0", dependencies: ["b"], setup() {} };`;
    const b = `export default { name: "b", version: "1.0.0", dependencies: ["a"], setup() {} };`;
    const { dir } = project({ a, b });
    let err: any = null;
    try {
      await loadPlugins(dir, { plugins: ["a", "b"] });
    } catch (e) {
      err = e;
    }
    rmSync(dir, { recursive: true, force: true });
    expect(err).toBeInstanceOf(PluginDependencyError);
    expect(String(err.message)).toContain("cycle");
  });

  test("a plugin that depends on itself is a cycle", async () => {
    const a = `export default { name: "a", version: "1.0.0", dependencies: ["a"], setup() {} };`;
    const { dir } = project({ a });
    let err: any = null;
    try {
      await loadPlugins(dir, { plugins: ["a"] });
    } catch (e) {
      err = e;
    }
    rmSync(dir, { recursive: true, force: true });
    expect(err).toBeInstanceOf(PluginDependencyError);
    expect(String(err.message)).toContain("cycle");
  });

  test("a plugin with no dependencies loads as before", async () => {
    const a = `export default { name: "a", version: "1.0.0", setup() {} };`;
    const { dir } = project({ a });
    const pm: any = await loadPlugins(dir, { plugins: ["a"] });
    const names = [...(pm.plugins?.keys?.() ?? [])];
    rmSync(dir, { recursive: true, force: true });
    expect(names).toContain("a");
  });

  test("a broken plugin still only warns, the build does not fail", async () => {
    const broken = `export default { name: "broken", version: "1.0.0", setup() { throw new Error("boom"); } };`;
    const ok = `export default { name: "ok", version: "1.0.0", setup() {} };`;
    const { dir } = project({ broken, ok });
    let threw = false;
    let pm: any = null;
    try {
      pm = await loadPlugins(dir, { plugins: ["broken", "ok"] });
    } catch {
      threw = true;
    }
    const names = pm ? [...(pm.plugins?.keys?.() ?? [])] : [];
    rmSync(dir, { recursive: true, force: true });
    expect(threw).toBe(false);
    expect(names).toContain("ok");
  });
});
