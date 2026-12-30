import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// One .tss imported by several pages is compiled once per page. The same
// warning used to print once per page; now it prints once per build.
// `--ignore CODE` silences a warning the way `tw check` already can.

const CLI = join(import.meta.dir, "..", "apps", "cli", "tw", "bin.ts");

function project(pages: number, tss: string) {
  const dir = mkdtempSync(join(tmpdir(), "tw-warn-"));
  mkdirSync(join(dir, "style"), { recursive: true });
  writeFileSync(join(dir, "style", "global.tss"), tss);
  for (let i = 0; i < pages; i++) {
    const sub = i === 0 ? "home" : join("home", "p" + i);
    mkdirSync(join(dir, sub), { recursive: true });
    const up = i === 0 ? "./style/global.tss" : "../../style/global.tss";
    writeFileSync(
      join(dir, sub, "page.tw"),
      `import "${up}"\n\npage {\n  title "t"\n  render static\n}\n\nh1 "hi"\n`,
    );
  }
  return dir;
}

function build(dir: string, args: string[] = []) {
  const r = spawnSync("bun", [CLI, "build", ...args], { cwd: dir, encoding: "utf-8" });
  return { out: (r.stdout ?? "") + (r.stderr ?? ""), status: r.status };
}

describe("tw build warnings", () => {
  test("a shared stylesheet's warning prints once, not once per page", () => {
    const dir = project(3, ".a { p 10px; uppercase }\n");
    const r = build(dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.out.split("TW319").length - 1).toBe(1);
  }, 90000);

  test("--ignore TW319 silences it, and the build still succeeds", () => {
    const dir = project(1, ".a { p 10px; uppercase }\n");
    const r = build(dir, ["--ignore", "TW319"]);
    rmSync(dir, { recursive: true, force: true });
    expect(r.out).not.toContain("TW319");
    expect(r.status).toBe(0);
  }, 90000);

  test("--ignore=TW319 and a comma list work the same way", () => {
    const dir = project(1, ".a { p 10px; uppercase }\n");
    const a = build(dir, ["--ignore=TW319"]);
    const b = build(dir, ["--ignore", "TW318,TW319"]);
    rmSync(dir, { recursive: true, force: true });
    expect(a.out).not.toContain("TW319");
    expect(b.out).not.toContain("TW319");
  }, 90000);

  test("without the flag the warning is printed", () => {
    const dir = project(1, ".a { p 10px; uppercase }\n");
    const r = build(dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.out).toContain("TW319");
  }, 90000);

  test("two pages with the same inline style warning are two warnings", () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-warn-inline-"));
    for (let i = 0; i < 2; i++) {
      const sub = i === 0 ? "home" : join("home", "q");
      mkdirSync(join(dir, sub), { recursive: true });
      writeFileSync(
        join(dir, sub, "page.tw"),
        'page {\n  title "t"\n  render static\n}\n\nstyle {\n  .x { p 10px; uppercase }\n}\n\nh1 "hi"\n',
      );
    }
    const r = build(dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.out.split("TW319").length - 1).toBe(2);
  }, 90000);
});
