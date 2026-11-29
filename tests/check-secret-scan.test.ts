import { describe, test, expect, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// End-to-end for `tw check`: the client-safe scan has to reach the CLI, and
// `--ignore` has to remove the finding without changing the exit code.
//
// The key is assembled at run time and written to a temp project, so no
// real-looking literal exists in this file.

const CLI = join(import.meta.dir, "..", "apps", "cli", "tw", "bin.ts");
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "tw-check-sec-"));
  dirs.push(dir);
  mkdirSync(join(dir, "home"), { recursive: true });
  writeFileSync(join(dir, "package.json"), '{"name":"p","private":true}');
  writeFileSync(join(dir, "tw.config.ts"), 'export default { name: "p" };\n');
  // a private key block, assembled here and written to disk
  const pk = ["-----BEGIN ", "RSA PRIVATE KEY-----"].join("");
  writeFileSync(join(dir, "home", "keys.ts"), `export const k = ${JSON.stringify(pk)};\n`);
  writeFileSync(join(dir, "home", "page.tw"), 'page { title "H" render static }\nimport "./keys.ts"\ndiv { p "hi" }\n');
  return dir;
}

function runCheck(dir: string, extra: string[] = []) {
  const p = Bun.spawnSync([process.execPath, CLI, "check", ...extra], { cwd: dir, stdout: "pipe", stderr: "pipe" });
  return { out: p.stdout.toString() + p.stderr.toString(), code: p.exitCode ?? 0 };
}

describe("tw check reports the client-safe scan", () => {
  test("TW311 appears and the exit code stays 0", () => {
    const dir = project();
    const r = runCheck(dir);
    expect(r.out).toContain("TW311");
    expect(r.code).toBe(0);
  }, 60000);

  test("--ignore TW311 removes the finding, exit code still 0", () => {
    const dir = project();
    const r = runCheck(dir, ["--ignore", "TW311"]);
    expect(r.out).not.toContain("TW311");
    expect(r.code).toBe(0);
  }, 60000);

  test("the finding carries file, line and column", () => {
    const dir = project();
    const r = runCheck(dir);
    const line = r.out.split("\n").find((l) => l.includes("TW311")) ?? "";
    expect(line).toMatch(/line \d+, col \d+/);
    expect(r.out).toContain("home/keys.ts");
  }, 60000);
});
