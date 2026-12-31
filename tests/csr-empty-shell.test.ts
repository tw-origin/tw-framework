import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// render csr serves an empty shell: no page markup in the HTML. The DOM is
// built at boot from the shell's own JS file.

const CLI = join(import.meta.dir, "..", "apps", "cli", "tw", "bin.ts");

const PAGE = `page {
  title "CSR Demo"
  render csr
}

state { count = 0 }

h1 "Hello"
p "count: {count}"
button on:click "count = count + 1" { "Add" }
`;

function build() {
  const dir = mkdtempSync(join(tmpdir(), "tw-csr-"));
  mkdirSync(join(dir, "home"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
  writeFileSync(join(dir, "home", "page.tw"), PAGE);
  const r = spawnSync("bun", [CLI, "build"], { cwd: dir, encoding: "utf-8" });
  let html = "";
  try { html = readFileSync(join(dir, ".tw", "index.html"), "utf-8"); } catch { /* none */ }
  return { dir, r, html };
}

describe("render csr serves an empty shell", () => {
  test("the HTML carries no page markup", () => {
    const { dir, r, html } = build();
    const files = readdirSync(join(dir, ".tw"));
    rmSync(dir, { recursive: true, force: true });
    expect(r.status).toBe(0);
    expect(html).toContain('<div id="tw-root"></div>');
    expect(html).not.toContain("Hello");
    expect(html).not.toContain("count:");
    expect(html).not.toContain("tw-csr-template");
    expect(files.some((f) => f.startsWith("__tw_csr_"))).toBe(true);
  }, 90000);

  test("the shell's JS file carries the markup", () => {
    const { dir } = build();
    const name = readdirSync(join(dir, ".tw")).find((f) => f.startsWith("__tw_csr_"));
    const js = name ? readFileSync(join(dir, ".tw", name), "utf-8") : "";
    rmSync(dir, { recursive: true, force: true });
    expect(js).toContain("__TW_CSR__");
    expect(js).toContain("Hello");
    // the interactive binding travels with the markup
    expect(js).toContain("data-tw-event-click");
    expect(js).toContain("data-tw-i");
  }, 90000);

  test("the HTML points at the shell file and keeps the scripts", () => {
    const { dir, html } = build();
    const name = readdirSync(join(dir, ".tw")).find((f) => f.startsWith("__tw_csr_")) ?? "";
    rmSync(dir, { recursive: true, force: true });
    expect(html).toContain("/" + name);
    expect(html).toContain("__tw_state");
    expect(html).toContain("/__tw_runtime.js");
    expect(html).toContain("innerHTML");
  }, 90000);
});
