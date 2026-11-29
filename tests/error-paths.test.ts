import { describe, test, expect, afterEach } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rewriteTempPaths, rewriteError, rewriteBunTempPaths } from "../packages/shared/tw/error-paths.ts";

// Temp filenames must never reach a developer. Bun's name is reversible from the
// string alone; Node's is not, so the inline map captured at import time does it.

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe("Bun temp paths are reversible with no registry", () => {
  test("a stack frame loses the override suffix", () => {
    const s = "    at boom (/app/home/.page.tw-override-91-0-pg1jo7.ts:2:13)";
    expect(rewriteBunTempPaths(s)).toBe("    at boom (/app/home/page.ts:2:13)");
  });

  test("dotted basenames survive", () => {
    const s = "at x (/a/.a.b.tw-override-12-1-xyz987.js:5:2)";
    expect(rewriteBunTempPaths(s)).toBe("at x (/a/a.b.js:5:2)");
  });

  test("text without a temp name is untouched", () => {
    const s = "at boom (/app/home/page.ts:2:13)";
    expect(rewriteBunTempPaths(s)).toBe(s);
  });
});

describe("rewriteError covers stack, message and AggregateError positions", () => {
  test("stack and message", () => {
    const e: any = new Error("failed at /app/.mod.tw-override-1-0-abc123.ts");
    e.stack = "Error: x\n    at f (/app/.mod.tw-override-1-0-abc123.ts:3:4)";
    rewriteError(e);
    expect(e.message).not.toContain("tw-override");
    expect(e.stack).not.toContain("tw-override");
    expect(e.stack).toContain("/app/mod.ts:3:4");
  });

  test("AggregateError errors[].position.file", () => {
    const inner: any = new Error("bad");
    inner.position = { file: "/app/.mod.tw-override-2-0-def456.ts", line: 1, column: 5 };
    const agg: any = new AggregateError([inner], '2 errors building "/app/.mod.tw-override-2-0-def456.ts"');
    rewriteError(agg);
    expect(inner.position.file).toBe("/app/mod.ts");
    expect(agg.message).not.toContain("tw-override");
  });
});

describe("Node: a late throw after cleanup still maps to the original", () => {
  test("path, line and column come from the inline map", async () => {
    const g: any = globalThis;
    const prev = g.__TW_NODE;
    g.__TW_NODE = true;
    try {
      const dir = mkdtempSync(join(tmpdir(), "tw-map-"));
      dirs.push(dir);
      const p = join(dir, "orig.ts");
      writeFileSync(p, 'export function boom(): never {\n  throw new Error("late");\n}\n');
      const { twImportTs } = await import("../packages/shared/tw/node-import.ts");
      const mod = await twImportTs(p, 9090);
      // the bundle file is already gone by now
      let stack = "";
      try { mod.boom(); } catch (e: any) { stack = rewriteTempPaths(String(e.stack)); }
      expect(stack).not.toMatch(/tw-\w+\.mjs/);
      expect(stack).toContain("orig.ts:2:");
    } finally {
      g.__TW_NODE = prev;
    }
  }, 60000);

  test("without an override the behaviour is unchanged", async () => {
    const g: any = globalThis;
    const prev = g.__TW_NODE;
    g.__TW_NODE = true;
    try {
      const dir = mkdtempSync(join(tmpdir(), "tw-map2-"));
      dirs.push(dir);
      const p = join(dir, "plain.ts");
      writeFileSync(p, "export const v = 7;\n");
      const { twImportTs } = await import("../packages/shared/tw/node-import.ts");
      const mod = await twImportTs(p, 9091);
      expect(mod.v).toBe(7);
    } finally {
      g.__TW_NODE = prev;
    }
  }, 60000);
});
