/**
 * Fail if any example stylesheet or scaffold template contains a token that is
 * neither a TSS shorthand nor a CSS property.
 *
 * Such a token compiles to `<token>: value`, which the browser drops without a
 * word -- that is how `fd column` and `radius 8px` shipped. This runs in CI with
 * no extra dependency: the property list is committed.
 *
 *   bun scripts/check-tss-tokens.ts
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { findUnknownProperties, compileTSSWithMap } from "@tw/compiler";

const ROOT = join(import.meta.dir, "..");

function walk(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, ext));
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}

type Hit = { file: string; line: number; property: string; message: string };
const hits: Hit[] = [];
// TW319: a line inside a block that produced no CSS.
const ignoredHits: { file: string; line: number; column: number; text: string }[] = [];

for (const file of walk(join(ROOT, "examples"), ".tss")) {
  const src = readFileSync(file, "utf-8");
  for (const u of findUnknownProperties(src, file)) {
    hits.push({ file: file.replace(ROOT + "/", ""), line: u.line, property: u.property, message: u.message });
  }
  for (const ig of compileTSSWithMap(src).ignored) {
    ignoredHits.push({ file: file.replace(ROOT + "/", ""), line: ig.line, column: ig.column, text: ig.text });
  }
}

// Scaffold templates: the strings create.ts writes as .tss files.
const createSrc = readFileSync(join(ROOT, "apps", "cli", "tw", "commands", "create.ts"), "utf-8");
const templateRe = /const (\w*[Tt]ss) = (?:T\()?`([\s\S]*?)`\)?;/g;
let templates = 0;
for (const m of createSrc.matchAll(templateRe)) {
  templates++;
  const name = `create.ts:${m[1]}`;
  for (const u of findUnknownProperties(m[2], name)) {
    hits.push({ file: name, line: u.line, property: u.property, message: u.message });
  }
  for (const ig of compileTSSWithMap(m[2]).ignored) {
    ignoredHits.push({ file: name, line: ig.line, column: ig.column, text: ig.text });
  }
}

const examples = walk(join(ROOT, "examples"), ".tss").length;
if (ignoredHits.length) {
  console.error(`\n  ${ignoredHits.length} line(s) that compile to nothing:\n`);
  for (const h of ignoredHits) {
    console.error(`  ${h.file}:${h.line}:${h.column}  ${JSON.stringify(h.text)}`);
    console.error(`    TW319: did not form a declaration and was ignored; join it to the previous line with a trailing \\ or ,`);
  }
  console.error("");
  process.exit(1);
}

if (hits.length) {
  console.error(`\n  ${hits.length} unknown TSS token(s):\n`);
  for (const h of hits) {
    console.error(`  ${h.file}:${h.line}  ${h.property}`);
    console.error(`    ${h.message.split("\n")[0]}`);
  }
  console.error("");
  process.exit(1);
}

console.log(`  tss tokens OK -- ${examples} example stylesheets, ${templates} scaffold templates, 0 unknown, 0 ignored lines`);
