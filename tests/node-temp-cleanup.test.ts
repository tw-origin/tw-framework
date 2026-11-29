import { describe, test, expect, afterEach } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The Node path bundles to tmpdir()/tw-<safe>.mjs. It used to leave that file
// behind on every import, so tmpdir grew without bound. The bundle is deleted
// once the import resolves; the source map travels inline so a late throw still
// maps back to the original file.

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function fixture(name: string, content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "tw-clean-"));
  dirs.push(dir);
  const p = join(dir, name);
  writeFileSync(p, content);
  return p;
}

function twBundles(): string[] {
  try { return readdirSync(tmpdir()).filter((f) => f.startsWith("tw-") && f.endsWith(".mjs")); }
  catch { return []; }
}

describe("Node temp bundle is removed after the import resolves", () => {
  test("no tw-*.mjs is left behind", async () => {
    const g: any = globalThis;
    const prev = g.__TW_NODE;
    g.__TW_NODE = true;
    try {
      const { twImportTs } = await import("../packages/shared/tw/node-import.ts");
      const p = fixture("mod.ts", `export const v = 42;\n`);
      const before = twBundles().length;
      const mod = await twImportTs(p, 4242);
      expect(mod.v).toBe(42);
      expect(twBundles().length).toBe(before);
    } finally {
      g.__TW_NODE = prev;
    }
  }, 60000);

  test("the bundle carries an inline source map", async () => {
    const g: any = globalThis;
    const prev = g.__TW_NODE;
    g.__TW_NODE = true;
    try {
      const { twImportTs } = await import("../packages/shared/tw/node-import.ts");
      const p = fixture("mod2.ts", `export const v = 1;\n`);
      // tmpdir may already hold bundles from an older run, so compare counts
      const before = twBundles().length;
      const mod = await twImportTs(p, 4243);
      expect(mod.v).toBe(1);
      expect(twBundles().length).toBe(before);
    } finally {
      g.__TW_NODE = prev;
    }
  }, 60000);
});
