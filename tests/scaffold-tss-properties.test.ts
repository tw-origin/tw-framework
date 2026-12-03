import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compileTSS } from "@tw/compiler";
import { CSS_PROPERTIES } from "../packages/compiler/tw/codegen/css-properties";

// Every project starts from this file. A token that is neither a TSS shorthand
// nor a CSS property compiles through as `<token>: value`, which the browser
// drops silently -- so a scaffolded app would ship styles that never applied.
//
// `radius 8px` sat in the blog template this way: `create-tw-framework --template
// blog` produced invalid CSS in style/blog.tss. tests/example-tss-properties.test.ts
// only covers examples/, so it could not see it.

const ROOT = join(import.meta.dir, "..");
const CREATE = join(ROOT, "apps", "cli", "tw", "commands", "create.ts");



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
          if (prop.startsWith("--") || CSS_PROPERTIES.has(prop)) continue;
          bad.push(`${name}: ${prop}`);
        }
      }
    }
    expect([...new Set(bad)].sort()).toEqual([]);
  });
});
