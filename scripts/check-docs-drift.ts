/**
 * Fail when a doc line has drifted from the code: a release-era promise, a
 * stale document count, a size claim that no longer matches.
 *
 *   bun scripts/check-docs-drift.ts
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const DOCS = join(ROOT, "docs");

/** Lines that were true once and are not any more. */
const STALE: { re: RegExp; why: string }[] = [
  { re: /before 2\.0\.0\b/, why: "release-era promise" },
  { re: /until 2\.0\.0\b/, why: "release-era promise" },
  { re: /2\.0\.0 ships/, why: "release-era promise" },
  { re: /~21\s*KB client runtime/i, why: "the client runtime is about 10 KB" },
];

const problems: string[] = [];

function scan(rel: string, text: string): void {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    for (const rule of STALE) {
      if (rule.re.test(lines[i])) problems.push(`${rel}:${i + 1}: ${rule.why}`);
    }
  }
}

const docFiles = readdirSync(DOCS).filter((f) => f.endsWith(".md")).sort();
for (const f of docFiles) scan("docs/" + f, readFileSync(join(DOCS, f), "utf-8"));

const readme = readFileSync(join(ROOT, "README.md"), "utf-8");
scan("README.md", readme);

// README claims a document count; it has to match docs/*.md.
const m = /all (\d+) documents/.exec(readme);
if (m) {
  const claimed = Number(m[1]);
  if (claimed !== docFiles.length) {
    problems.push(`README.md: says ${claimed} documents, docs/*.md has ${docFiles.length}`);
  }
} else {
  problems.push("README.md: no 'all N documents' line to check");
}

if (problems.length > 0) {
  console.error("docs drift:");
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log(`docs drift OK -- ${docFiles.length} documents, no stale lines`);
