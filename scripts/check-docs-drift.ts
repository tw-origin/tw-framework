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

// Every code the compiler can emit needs its own entry in the error reference.
// The registry is the source of truth: a code with no `### TWnnn` heading is a
// page of the reference that does not exist.
const codesSrc = readFileSync(join(ROOT, "packages", "compiler", "tw", "diagnostics", "codes.ts"), "utf-8");
const emitted: string[] = [];
for (const m of codesSrc.matchAll(/^\s*(TW\d{3}):\s*\{[^}]*\}/gm)) {
  if (!/reserved:\s*true/.test(m[0])) emitted.push(m[1]);
}
const errRef = readFileSync(join(DOCS, "error-reference.md"), "utf-8");
const documented = new Set([...errRef.matchAll(/^### (TW\d{3})\b/gm)].map((m) => m[1]));
const undocumented = emitted.filter((c) => !documented.has(c));
if (undocumented.length > 0) {
  problems.push(
    `docs/error-reference.md: ${undocumented.length} emitted code(s) have no "### TWnnn" section: ` +
      undocumented.join(", "),
  );
}

if (problems.length > 0) {
  console.error("docs drift:");
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log(
  `docs drift OK -- ${docFiles.length} documents, no stale lines, ${emitted.length} emitted codes documented`,
);
