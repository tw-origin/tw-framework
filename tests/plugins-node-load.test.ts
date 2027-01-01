import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolvePlugin } from "../packages/plugins/tw/resolve";
import { loadPlugins } from "../packages/plugins/tw/index";

// A plugin shipped as plain JS needs no transform, so it loads on Node as well
// as Bun. A .ts plugin is transformed on Node -- the resolve side is what these
// tests cover.

function project(pluginFile: string, body: string) {
  const dir = mkdtempSync(join(tmpdir(), "tw-plugin-node-"));
  mkdirSync(join(dir, "plugins"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
  writeFileSync(join(dir, "plugins", pluginFile), body);
  return dir;
}

const PLUGIN = `export default {
  name: "hit-counter",
  version: "1.0.0",
  setup() {},
};
`;

describe("plugins resolve without a TypeScript extension", () => {
  test("a local plugin can be plugins/<name>.js", () => {
    const dir = project("hit-counter.js", PLUGIN);
    const r = resolvePlugin("hit-counter", dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.error).toBeUndefined();
    expect(r.file?.endsWith("hit-counter.js")).toBe(true);
  });

  test("a local plugin can be plugins/<name>.mjs", () => {
    const dir = project("hit-counter.mjs", PLUGIN);
    const r = resolvePlugin("hit-counter", dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.file?.endsWith("hit-counter.mjs")).toBe(true);
  });

  test("an explicit path can end in .js", () => {
    const dir = project("hit-counter.js", PLUGIN);
    const r = resolvePlugin("./plugins/hit-counter.js", dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.error).toBeUndefined();
    expect(r.kind).toBe("path");
  });

  test("a .ts plugin still resolves as before", () => {
    const dir = project("hit-counter.ts", PLUGIN);
    const r = resolvePlugin("hit-counter", dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.file?.endsWith("hit-counter.ts")).toBe(true);
  });

  test("a .js plugin listed in tw.config.ts loads", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-plugin-node-"));
    mkdirSync(join(dir, "plugins"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
    writeFileSync(
      join(dir, "plugins", "hit-counter.js"),
      `import { writeFileSync } from "node:fs";\n` +
        `export default {\n  name: "hit-counter",\n  version: "1.0.0",\n` +
        `  setup() { writeFileSync(${JSON.stringify(join(dir, "loaded.txt"))}, "yes"); },\n};\n`,
    );
    await loadPlugins(dir, { plugins: ["hit-counter"] });
    const loaded = existsSync(join(dir, "loaded.txt"));
    rmSync(dir, { recursive: true, force: true });
    expect(loaded).toBe(true);
  });
});
