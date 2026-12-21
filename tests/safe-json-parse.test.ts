import { describe, test, expect } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// safeJsonParse called itself instead of JSON.parse, so every call recursed
// until the stack overflowed and the catch returned the fallback.
//
// The island-props path in renderServerComponent cannot be asserted end to end:
// its regex expects data-props='...' with single quotes, but the HTML is
// attribute-normalised to data-props="&quot;..." before the regex runs, so it
// never matches and the islands array is always empty. That is a separate bug;
// this guard covers the parser itself.

describe("every safeJsonParse uses JSON.parse", () => {
  test("no copy calls itself", () => {
    const root = join(import.meta.dir, "..", "packages");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d)) {
        const p = join(d, e);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".ts")) files.push(p);
      }
    };
    walk(root);

    const bad: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf-8");
      const re = /function\s+safeJsonParse\s*(?:<[^>]*>)?\s*\([^)]*\)[^{]*\{([\s\S]*?)\n\}/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src)) !== null) {
        const body = m[1];
        if (!body.includes("JSON.parse")) bad.push(f);
        else if (/\bsafeJsonParse\s*\(/.test(body)) bad.push(f);
      }
    }
    expect(bad).toEqual([]);
  });
});
