import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { resolvePageImports, pageImportsSync, preloadPageImports, compileSync } from "@tw/compiler";

// A page's own imports are usable in an interpolation -- a call (`{shout('x')}`)
// and a constant (`{SAFE_VAL}`) -- on a static page, an ssr page and in dev.

const CLI = join(import.meta.dir, "..", "apps", "cli", "tw", "bin.ts");

function project(page: string) {
  const dir = mkdtempSync(join(tmpdir(), "tw-imports-"));
  mkdirSync(join(dir, "home"), { recursive: true });
  mkdirSync(join(dir, "utils"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
  writeFileSync(
    join(dir, "utils", "helpers.ts"),
    'export function shout(s: string) { return String(s).toUpperCase(); }\nexport const SAFE_VAL = "ok";\n',
  );
  writeFileSync(join(dir, "home", "page.tw"), page);
  return dir;
}

describe("resolvePageImports", () => {
  test("reads the page's relative imports", async () => {
    const page = 'import { shout, SAFE_VAL } from "../utils/helpers"\n\npage { title "t" render ssr }\n\np "x"\n';
    const dir = project(page);
    const got = await resolvePageImports(page, join(dir, "home", "page.tw"), dir);
    rmSync(dir, { recursive: true, force: true });
    expect(typeof got.shout).toBe("function");
    expect(got.SAFE_VAL).toBe("ok");
  });

  test("preload fills the sync cache the pipeline reads", async () => {
    const page = 'import { SAFE_VAL } from "../utils/helpers"\n\npage { title "t" render ssr }\n\np "x"\n';
    const dir = project(page);
    const file = join(dir, "home", "page.tw");
    await preloadPageImports([file], dir);
    const got = pageImportsSync(file);
    rmSync(dir, { recursive: true, force: true });
    expect(got.SAFE_VAL).toBe("ok");
  });
});

describe("imports in an interpolation", () => {
  test("a constant resolves", () => {
    const r = compileSync('page { title "t" render static }\n\np "v: {SAFE_VAL}"\n', {
      filePath: "page.tw",
      imports: { SAFE_VAL: "ok" },
    } as any);
    expect(r.html).toContain("v: ok");
  });

});

describe("tw build", () => {
  test("a static page renders an imported constant", () => {
    const dir = project(
      'import { SAFE_VAL } from "../utils/helpers"\n\npage { title "t" render static }\n\np "v: {SAFE_VAL}"\n',
    );
    const r = spawnSync("bun", [CLI, "build"], { cwd: dir, encoding: "utf-8" });
    let html = "";
    try { html = readFileSync(join(dir, ".tw", "index.html"), "utf-8"); } catch { /* no file */ }
    rmSync(dir, { recursive: true, force: true });
    expect(r.status).toBe(0);
    expect(html).toContain("v: ok");
  }, 90000);

  test("an ssr page builds with an imported helper", () => {
    const dir = project(
      'import { shout } from "../utils/helpers"\n\npage { title "t" render ssr }\n\np "x: {shout(\'hello\')}"\n',
    );
    const r = spawnSync("bun", [CLI, "build"], { cwd: dir, encoding: "utf-8" });
    rmSync(dir, { recursive: true, force: true });
    expect(r.status).toBe(0);
    expect((r.stdout ?? "") + (r.stderr ?? "")).not.toContain("TW1007");
  }, 90000);
});

describe("an import that did not resolve warns", () => {
  const src = 'import { shout } from "../utils/helpers"\n\npage { title "t" render static }\n\np "v: {shout(\'hi\')}"\n';
  const constSrc = 'import { SAFE_VAL } from "../utils/helpers"\n\npage { title "t" render static }\n\np "v: {SAFE_VAL}"\n';

  test("a call whose binding never arrived warns TW098", () => {
    const r = compileSync(src, { filePath: "page.tw", imports: {} } as any);
    expect((r.diagnostics ?? []).map((d: any) => d.code)).toContain("TW098");
  });

  test("a constant whose binding never arrived warns TW096", () => {
    const r = compileSync(constSrc, { filePath: "page.tw", imports: {} } as any);
    expect((r.diagnostics ?? []).map((d: any) => d.code)).toContain("TW096");
  });

  test("a resolved import does not warn", () => {
    const r = compileSync(src, { filePath: "page.tw", imports: { shout: (s: string) => s } } as any);
    expect((r.diagnostics ?? []).map((d: any) => d.code)).not.toContain("TW098");
  });
});
