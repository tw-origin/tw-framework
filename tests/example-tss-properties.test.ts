import { describe, test, expect } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { compileTSS, TSS_SHORTHANDS } from "@tw/compiler";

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
const KNOWN = new Set<string>([
  ...Object.values(TSS_SHORTHANDS),
  "flex-direction", "border-radius", "list-style", "text-decoration",
  "grid-template-columns", "grid-template-rows", "aspect-ratio",
  "border-bottom", "border-top", "border-left", "border-right",
  "border-width", "border-style", "border-color", "border-collapse",
  "background-color", "background-image", "background-size", "background-position",
  "background-repeat", "background-clip", "background-attachment",
  "object-fit", "object-position", "overflow-x", "overflow-y",
  "flex", "flex-wrap", "flex-grow", "flex-shrink", "flex-basis",
  "align-items", "align-self", "align-content", "justify-content", "justify-items",
  "place-items", "place-content", "text-align", "text-transform", "text-indent",
  "text-overflow", "white-space", "word-break", "word-spacing", "word-wrap",
  "font-family", "font-size", "font-weight", "font-style", "font-variant",
  "line-height", "letter-spacing", "vertical-align", "text-shadow",
  "box-shadow", "box-sizing", "border-box", "outline-offset",
  "transition", "transition-property", "transition-duration",
  "transition-timing-function", "transition-delay",
  "animation", "animation-name", "animation-duration", "animation-delay",
  "animation-iteration-count", "animation-timing-function", "animation-fill-mode",
  "transform", "transform-origin", "filter", "backdrop-filter", "will-change",
  "pointer-events", "user-select", "cursor", "content", "visibility", "opacity",
  "position", "inset", "float", "clear", "direction", "unicode-bidi",
  "grid-column", "grid-row", "grid-gap", "gap", "column-gap", "row-gap",
  "grid-auto-flow", "grid-auto-columns", "grid-auto-rows", "grid-area",
  "scroll-behavior", "scrollbar-width", "scrollbar-color", "scroll-margin",
  "list-style-type", "list-style-position", "list-style-image",
  "min-width", "max-width", "min-height", "max-height",
  "border-top-left-radius", "border-top-right-radius",
  "border-bottom-left-radius", "border-bottom-right-radius",
  "border-image", "clip-path", "mask", "isolation", "mix-blend-mode",
]);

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
          if (KNOWN.has(prop)) continue;
          bad.push(`${file.replace(ROOT + "/", "")}: ${prop}`);
        }
      }
    }
    expect([...new Set(bad)].sort()).toEqual([]);
  });
});
