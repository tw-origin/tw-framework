import { describe, test, expect } from "bun:test";
import { compileTSS } from "@tw/compiler";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Multi-line continuation must not change the CSS of any existing .tss file.
// The examples are the corpus; a hash over their compiled output catches a
// change without storing 68 expected files.
//
// When you add or edit an example, update the hash below.

const ROOT = join(import.meta.dir, "..");

function compileExamples(): { count: number; hash: string } {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".tss")) files.push(p);
    }
  };
  walk(join(ROOT, "examples"));
  const h = createHash("sha256");
  for (const f of files.sort()) {
    h.update(f.replace(ROOT + "/", "") + " :: " + String(compileTSS(readFileSync(f, "utf-8"))) + "\n");
  }
  return { count: files.length, hash: h.digest("hex") };
}

describe("examples compile identically", () => {
  test("golden hash", () => {
    const { count, hash } = compileExamples();
    expect(count).toBe(70);
    expect(hash).toBe("8b9c224cb7f53857c07faa07173ebec7a1baaf2206a411e63cc5f9828c1dd789");
  });
});
