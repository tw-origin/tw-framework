import { describe, test, expect } from "bun:test";
import { compileTSSWithMap, tssDiagnostics } from "@tw/compiler";
import { compile } from "@tw/compiler";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// TW318 (unknown token), TW319 (a line that produced no CSS) and TW320 (a "("
// that is never closed) used to show up only in `tw check`. `tw build` now
// prints them too, and the CSS is unchanged either way.

describe("TW320: unclosed parenthesis", () => {
  test("reports the line and column of the open paren", () => {
    const r = compileTSSWithMap(".a {\n  bg linear-gradient(red\n  blue\n}");
    expect(r.unclosed).toEqual([{ line: 2, column: 21 }]);
  });

  test("a closed paren is not reported", () => {
    expect(compileTSSWithMap(".a {\n  bg linear-gradient(red, blue)\n}").unclosed).toEqual([]);
  });

  test("a paren inside a url() is not reported", () => {
    expect(compileTSSWithMap(".a {\n  bg url(a,b.png)\n}").unclosed).toEqual([]);
  });

  test("a paren inside a string is not reported", () => {
    expect(compileTSSWithMap('.a {\n  content "("\n}').unclosed).toEqual([]);
  });

  test("the CSS is the same as before -- the warning is the only addition", () => {
    const r = compileTSSWithMap(".a {\n  bg linear-gradient(red\n  blue\n}");
    expect(r.css).toBe(".a { background: linear-gradient(red blue }");
  });
});

describe("tssDiagnostics", () => {
  test("TW319 for a bare line", () => {
    const d = tssDiagnostics(".a {\n  p 10px\n  12px\n}");
    expect(d.map((x) => x.code)).toEqual(["TW319"]);
    expect(d[0].severity).toBe("warning");
    expect(d[0].line).toBe(3);
  });

  test("TW320 for an unclosed paren", () => {
    const d = tssDiagnostics(".a {\n  bg linear-gradient(red\n  blue\n}");
    expect(d.map((x) => x.code)).toEqual(["TW320"]);
  });

  test("TW318 for an unknown token", () => {
    const d = tssDiagnostics(".a {\n  fd column\n}");
    expect(d.map((x) => x.code)).toContain("TW318");
  });

  test("a clean stylesheet produces nothing", () => {
    expect(tssDiagnostics(".a {\n  p 10px\n  m 0\n}")).toEqual([]);
  });
});

describe("tw build prints the .tss warnings", () => {
  const build = (tss: string) => {
    const dir = mkdtempSync(join(tmpdir(), "tw-tss-warn-"));
    mkdirSync(join(dir, "home"), { recursive: true });
    mkdirSync(join(dir, "style"), { recursive: true });
    writeFileSync(join(dir, "style", "global.tss"), tss);
    writeFileSync(
      join(dir, "home", "page.tw"),
      'import "./../style/global.tss"\n\npage {\n  title "t"\n  render static\n}\n\nh1 "hi"\n',
    );
    const r = spawnSync("bun", [join(import.meta.dir, "..", "apps", "cli", "tw", "bin.ts"), "build"], {
      cwd: dir,
      encoding: "utf-8",
    });
    const out = (r.stdout ?? "") + (r.stderr ?? "");
    const css = (() => { try { return require("node:fs").readFileSync(join(dir, ".tw", "static", "index.html"), "utf-8"); } catch { return ""; } })();
    rmSync(dir, { recursive: true, force: true });
    return { out, status: r.status, html: css };
  };

  test("a bare line shows TW319 and does not fail the build", () => {
    const r = build(".a { p 10px; uppercase }\n");
    expect(r.out).toContain("TW319");
    expect(r.status).toBe(0);
  }, 60000);

  test("an unclosed paren shows TW320", () => {
    const r = build(".a { bg linear-gradient(red\n}\n");
    expect(r.out).toContain("TW320");
    expect(r.status).toBe(0);
  }, 60000);

  test("a clean stylesheet prints no warning", () => {
    const r = build(".a { p 10px; m 0 }\n");
    expect(r.out).not.toContain("TW319");
    expect(r.out).not.toContain("TW320");
    expect(r.status).toBe(0);
  }, 60000);
});

describe("compile() carries the .tss warnings", () => {
  test("TW319 reaches diagnostics", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-tss-cmp-"));
    mkdirSync(join(dir, "style"), { recursive: true });
    writeFileSync(join(dir, "style", "s.tss"), ".a { p 10px; uppercase }\n");
    const src = 'import "./style/s.tss"\n\npage {\n  title "t"\n  render static\n}\n\nh1 "hi"\n';
    const r = await compile(src, { filePath: join(dir, "page.tw") } as any);
    rmSync(dir, { recursive: true, force: true });
    expect(r.diagnostics.some((d) => d.code === "TW319")).toBe(true);
  });
});
