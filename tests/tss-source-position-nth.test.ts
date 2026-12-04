import { describe, test, expect } from "bun:test";
import { compileTSSWithMap } from "@tw/compiler";
import { validateCssValues } from "../packages/compiler/tw/codegen/css-values";
import { createRequire } from "node:module";

// The map is matched by property name plus nth occurrence. Counting only the
// occurrences that turn out invalid made the second `color` report the first
// one's line: `c red` is valid, `c 12px` is not, and the finding for 12px came
// back on line 2 instead of line 5.

const load = async () => createRequire(import.meta.url)("css-tree");
let hasCsstree = true;
try { createRequire(import.meta.url)("css-tree"); } catch { hasCsstree = false; }

const SRC = `.a {
  c red
}
.b {
  c 12px
}`;

describe("TW310 source position: repeated property", () => {
  test("the invalid occurrence reports its own line, not the first one's", async () => {
    if (!hasCsstree) return; // optional dependency; the pass is skipped without it
    const { css, declarations } = compileTSSWithMap(SRC);
    const result = await validateCssValues(css, load, declarations);
    const hit = result.findings.find((f) => f.code === "TW310");
    expect(hit).toBeDefined();
    expect(hit!.message).toContain("color");
    expect(hit!.line).toBe(5);   // `c 12px`
    expect(hit!.col).toBe(3);
  });

  test("both occurrences are counted, valid or not", () => {
    const { declarations } = compileTSSWithMap(SRC);
    const colors = declarations.filter((d) => d.property === "color");
    expect(colors.map((d) => d.line)).toEqual([2, 5]);
  });

  test("an unmatched declaration says the position is the compiled one", async () => {
    if (!hasCsstree) return;
    const { css } = compileTSSWithMap(SRC);
    // Hand over an empty map: nothing can match, so the fallback must announce
    // itself instead of silently showing a compiled line.
    const result = await validateCssValues(css, load, []);
    const hit = result.findings.find((f) => f.code === "TW310");
    expect(hit).toBeDefined();
    expect(hit!.message).toContain("compiled CSS line");
  });
});
