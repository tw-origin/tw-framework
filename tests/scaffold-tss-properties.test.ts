import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compileTSS, TSS_SHORTHANDS } from "@tw/compiler";

// Every project starts from this file. A token that is neither a TSS shorthand
// nor a CSS property compiles through as `<token>: value`, which the browser
// drops silently -- so a scaffolded app would ship styles that never applied.
//
// `radius 8px` sat in the blog template this way: `create-tw-framework --template
// blog` produced invalid CSS in style/blog.tss. tests/example-tss-properties.test.ts
// only covers examples/, so it could not see it.

const ROOT = join(import.meta.dir, "..");
const CREATE = join(ROOT, "apps", "cli", "tw", "commands", "create.ts");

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
  "box-shadow", "box-sizing", "outline-offset", "transition",
  "transition-property", "transition-duration", "transition-timing-function",
  "transition-delay", "animation", "animation-name", "animation-duration",
  "animation-delay", "animation-iteration-count", "animation-timing-function",
  "animation-fill-mode", "transform", "transform-origin", "filter",
  "backdrop-filter", "will-change", "pointer-events", "user-select", "cursor",
  "content", "visibility", "opacity", "position", "inset", "float", "clear",
  "direction", "unicode-bidi", "grid-column", "grid-row", "grid-gap", "gap",
  "column-gap", "row-gap", "grid-auto-flow", "grid-auto-columns", "grid-auto-rows",
  "grid-area", "scroll-behavior", "scrollbar-width", "scrollbar-color",
  "scroll-margin", "list-style-type", "list-style-position", "list-style-image",
  "min-width", "max-width", "min-height", "max-height",
  "border-top-left-radius", "border-top-right-radius",
  "border-bottom-left-radius", "border-bottom-right-radius",
  "border-image", "clip-path", "mask", "isolation", "mix-blend-mode",
]);

// Pull every stylesheet template out of create.ts: the `const xTss = \`...\``
// and `const xTss = T(\`...\`)` blocks, one per generated .tss file.
function stylesheetTemplates(src: string): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = [];
  const re = /const (\w*[Tt]ss) = (?:T\()?`([\s\S]*?)`\)?;/g;
  for (const m of src.matchAll(re)) out.push({ name: m[1], body: m[2] });
  return out;
}

describe("create.ts: scaffold stylesheets use only real properties", () => {
  const src = readFileSync(CREATE, "utf8");
  const templates = stylesheetTemplates(src);

  test("found the stylesheet templates", () => {
    expect(templates.length).toBeGreaterThanOrEqual(6);
  });

  test("every generated .tss emits real CSS properties", () => {
    const bad: string[] = [];
    for (const { name, body } of templates) {
      const css = String(compileTSS(body, { filePath: name + ".tss" }));
      for (const line of css.split("\n")) {
        const open = line.lastIndexOf("{");
        if (open === -1) continue;
        const block = line.slice(open + 1).replace(/\}[^}]*$/, "");
        for (const m of block.matchAll(/(?:^|;)\s*([a-zA-Z-]+)\s*:/g)) {
          const prop = m[1];
          if (prop.startsWith("--") || KNOWN.has(prop)) continue;
          bad.push(`${name}: ${prop}`);
        }
      }
    }
    expect([...new Set(bad)].sort()).toEqual([]);
  });
});
