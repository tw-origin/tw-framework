import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MDN_DATA_VERSION } from "../packages/compiler/tw/codegen/css-properties";

// The property list in css-properties.ts is generated from mdn-data at a pinned
// version, and the pin lives in three places. Nothing else checks that they
// agree: bumping mdn-data in package.json alone leaves a stale 509-property list
// and every test still passes, because the generate script is the only thing
// that reads the pin -- and only when someone runs it.
//
// So: package.json, the generator's constant, and the generated header must all
// name the same version.

const ROOT = join(import.meta.dir, "..");

function generatorPin(): string {
  const src = readFileSync(join(ROOT, "scripts", "generate-css-properties.ts"), "utf8");
  const m = /const MDN_VERSION = "([^"]+)"/.exec(src);
  if (!m) throw new Error("MDN_VERSION not found in scripts/generate-css-properties.ts");
  return m[1];
}

function packagePin(): string {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const v = pkg.devDependencies?.["mdn-data"];
  if (!v) throw new Error("mdn-data is not a devDependency in package.json");
  return String(v).replace(/^[\^~]/, "");
}

function headerPin(): string {
  const src = readFileSync(join(ROOT, "packages", "compiler", "tw", "codegen", "css-properties.ts"), "utf8");
  const m = /Source: mdn-data ([\d.]+)/.exec(src);
  if (!m) throw new Error("mdn-data version not found in the css-properties.ts header");
  return m[1];
}

describe("mdn-data version pin", () => {
  test("package.json, the generator and the generated header agree", () => {
    const pkg = packagePin();
    const gen = generatorPin();
    const head = headerPin();
    expect({ pkg, gen, head }).toEqual({ pkg: gen, gen, head: gen });
  });

  test("the exported constant matches the header", () => {
    expect(MDN_DATA_VERSION).toBe(headerPin());
  });
});
