import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// TW1007: a server-only import is a build error on a request-time page too,
// not only on a static one.

const CLI = join(import.meta.dir, "..", "apps", "cli", "tw", "bin.ts");

function project(opts: { page: string; lib?: string; libFile?: string }) {
  const dir = mkdtempSync(join(tmpdir(), "tw1007-"));
  mkdirSync(join(dir, "home"), { recursive: true });
  mkdirSync(join(dir, "lib"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
  writeFileSync(join(dir, "lib", opts.libFile ?? "db.ts"), opts.lib ?? 'export const secret = "x";\n');
  writeFileSync(join(dir, "home", "page.tw"), opts.page);
  return dir;
}

function build(dir: string) {
  const r = spawnSync("bun", [CLI, "build"], { cwd: dir, encoding: "utf-8" });
  return { out: (r.stdout ?? "") + (r.stderr ?? ""), status: r.status };
}

const SSR = (spec: string) =>
  `import { secret } from "${spec}"\n\npage { title "t" render ssr }\n\nh1 "{secret}"\n`;

describe("TW1007 on a request-time page", () => {
  test("a relative import into lib/ fails the build", () => {
    const dir = project({ page: SSR("../lib/db") });
    const r = build(dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.out).toContain("TW1007");
    expect(r.status).toBe(1);
  }, 60000);

  test("a bare lib/ specifier fails the build too", () => {
    const dir = project({ page: SSR("lib/db") });
    const r = build(dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.out).toContain("TW1007");
    expect(r.status).toBe(1);
  }, 60000);

  test("a @tw/client-safe module is allowed", () => {
    const dir = project({
      page: SSR("../lib/db"),
      lib: 'import "@tw/client-safe"\nexport const secret = "x";\n',
    });
    const r = build(dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.out).not.toContain("TW1007");
    expect(r.status).toBe(0);
  }, 60000);

  test("an import inside a server block is allowed", () => {
    const dir = project({
      page: 'import { secret } from "../lib/db"\n\npage { title "t" render ssr }\n\nh1 "hi"\n',
    });
    const r = build(dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.status).toBe(0);
  }, 60000);

  test("the failure line uses an em dash, not a stray 14", () => {
    const dir = project({ page: SSR("../lib/db") });
    const r = build(dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.out).toContain("Build failed — server-only module in client module");
    expect(r.out).not.toContain("Build failed  14");
  }, 60000);
});

describe("TW1007 and the @tw/client-safe marker", () => {
  test("a *.server.ts file cannot opt out -- the name wins", () => {
    const dir = project({
      page: SSR("../lib/db.server"),
      libFile: "db.server.ts",
      lib: 'import "@tw/client-safe"\nexport const secret = "x";\n',
    });
    const r = build(dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.out).toContain("TW1007");
    expect(r.status).toBe(1);
    // the message says the opt-out is for lib/*.ts only, and to rename
    expect(r.out).toContain("lib/*.ts only");
    expect(r.out).toContain("rename");
  }, 60000);
});
