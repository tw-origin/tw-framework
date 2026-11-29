import { describe, test, expect, afterEach } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripModuleMarkers } from "../packages/compiler/tw/server-blocks/index.ts";
import { twImportTs } from "../packages/shared/tw/node-import.ts";

// Deleting the marker import used to delete its newline too, shortening the
// file by a line. Every stack frame below a marker was then off by one -- hidden
// only because the frame also carried a temp filename. The line is blanked now
// and the newline stays.

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function fixture(name: string, content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "tw-marker-"));
  dirs.push(dir);
  const p = join(dir, name);
  writeFileSync(p, content);
  return p;
}

describe("stripModuleMarkers keeps the file's line count", () => {
  test("LF: the marker line stays, blank", () => {
    const src = 'import "@tw/server-only";\nexport const a = 1;\n';
    const out = stripModuleMarkers(src);
    expect(out.split("\n").length).toBe(src.split("\n").length);
    expect(out.split("\n")[0]).toBe("");
    expect(out.split("\n")[1]).toBe("export const a = 1;");
  });

  test("CRLF: the marker line stays, and the rest keeps CRLF", () => {
    const src = 'import "@tw/server-only";\r\nexport const a = 1;\r\n';
    const out = stripModuleMarkers(src);
    expect(out.split("\r\n").length).toBe(src.split("\r\n").length);
    expect(out).toContain("export const a = 1;\r\n");
  });

  test("both markers, on consecutive lines", () => {
    const src = 'import "@tw/server-only";\nimport "@tw/client-safe";\nexport const a = 1;\n';
    const out = stripModuleMarkers(src);
    expect(out.split("\n").length).toBe(4);
    expect(out).toContain("export const a = 1;");
  });

  test("a marker on the last line without a trailing newline", () => {
    const src = 'export const a = 1;\nimport "@tw/server-only";';
    const out = stripModuleMarkers(src);
    expect(out.split("\n").length).toBe(2);
  });
});

describe("a throw below a marker reports the ORIGINAL line", () => {
  test("Bun: line 3 stays line 3", async () => {
    const src = 'import "@tw/server-only";\nexport function boom(): never {\n  throw new Error("marker case");\n}\n';
    const p = fixture("mod.ts", src);
    const stripped = stripModuleMarkers(src);
    const mod = await twImportTs(p, 1, { source: stripped });
    let frame = "";
    try { mod.boom(); } catch (e: any) {
      frame = String(e.stack).split("\n").find((l: string) => l.includes("boom")) ?? "";
    }
    expect(frame).toContain(":3:");
  });
});
