import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// `tw check` compiled the page without its imports, so a name that never
// resolved produced no TW096/TW098 while `tw build` did.

const CLI = join(import.meta.dir, "..", "apps", "cli", "tw", "bin.ts");

function project(helpers?: string) {
  const dir = mkdtempSync(join(tmpdir(), "tw-check-"));
  mkdirSync(join(dir, "home"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
  if (helpers) {
    mkdirSync(join(dir, "lib"), { recursive: true });
    writeFileSync(join(dir, "lib", "helpers.ts"), helpers);
  }
  writeFileSync(
    join(dir, "home", "page.tw"),
    'import { shout } from "@./lib/helpers"\n\npage { title "t" render static }\n\np "v: {shout(\'hi\')}"\n',
  );
  return dir;
}

const check = (dir: string) =>
  spawnSync("bun", [CLI, "check"], { cwd: dir, encoding: "utf-8" });

describe("tw check resolves the page's imports", () => {
  test("an unresolved import warns TW098", () => {
    const dir = project(); // no lib/helpers.ts
    const r = check(dir);
    rmSync(dir, { recursive: true, force: true });
    expect((r.stdout ?? "") + (r.stderr ?? "")).toContain("TW098");
  }, 60000);

  test("a resolved import stays clean", () => {
    const dir = project("export const shout = (s: string) => s.toUpperCase();\n");
    const r = check(dir);
    rmSync(dir, { recursive: true, force: true });
    const out = (r.stdout ?? "") + (r.stderr ?? "");
    expect(out).not.toContain("TW098");
    expect(out).not.toContain("TW096");
  }, 60000);
});
