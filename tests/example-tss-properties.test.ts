import { describe, test, expect } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { compileTSS } from "@tw/compiler";
import { CSS_PROPERTIES } from "../packages/compiler/tw/codegen/css-properties";

// The examples are documentation: people copy them. A token that is not a TSS
// shorthand and not a CSS property compiles straight through as `<token>: value`,
// which the browser drops silently -- no error, no warning, just missing styles.
//
// This catches the class of mistake that shipped in 2.1.0: `fd column` became
// `fd: column` in eight example stylesheets, `radius 8px` became `radius: 8px`,
// and `list none` became `list: none`.

const ROOT = join(import.meta.dir, "..");

function tssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tssFiles(p));
    else if (p.endsWith(".tss")) out.push(p);
  }
  return out;
}

// Properties the framework's own shorthands expand to, plus the long-form names
// the examples legitimately write. Anything outside this set is suspect.


describe("examples: every emitted property is a real CSS property", () => {
  const files = tssFiles(join(ROOT, "examples"));

  test("there are stylesheets to check", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  test("no stylesheet emits an unknown property", () => {
    const bad: string[] = [];
    for (const file of files) {
      const css = String(compileTSS(readFileSync(file, "utf8"), { filePath: file }));
      for (const line of css.split("\n")) {
        // Only the part after the last `{` is declarations. A selector such as
        // `a:hover` also matches `<word>:` and would be a false positive.
        const open = line.lastIndexOf("{");
        if (open === -1) continue;
        const body = line.slice(open + 1).replace(/\}[^}]*$/, "");
        for (const m of body.matchAll(/(?:^|;)\s*([a-zA-Z-]+)\s*:/g)) {
          const prop = m[1];
          if (prop.startsWith("--")) continue;      // custom property
          if (CSS_PROPERTIES.has(prop)) continue;
          bad.push(`${file.replace(ROOT + "/", "")}: ${prop}`);
        }
      }
    }
    expect([...new Set(bad)].sort()).toEqual([]);
  });
});
