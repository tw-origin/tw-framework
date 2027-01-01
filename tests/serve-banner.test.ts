import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { serveScheme } from "@tw/server";

// The serve banner said https:// even with no SSL: the tls option object is
// always truthy, so the check has to look at its `tls` key.

const CLI = join(import.meta.dir, "..", "apps", "cli", "tw", "bin.ts");

function project() {
  const dir = mkdtempSync(join(tmpdir(), "tw-banner-"));
  mkdirSync(join(dir, "home"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, type: "module" }));
  writeFileSync(join(dir, "home", "page.tw"), 'page { title "t" render static }\n\nh1 "hi"\n');
  return dir;
}

describe("serve banner", () => {
  test("prints http:// when SSL is off", () => {
    const dir = project();
    spawnSync("bun", [CLI, "build"], { cwd: dir, encoding: "utf-8" });
    const r = spawnSync("bun", [CLI, "serve", "--port", "8391"], {
      cwd: dir, encoding: "utf-8", timeout: 6000,
    });
    rmSync(dir, { recursive: true, force: true });
    const out = (r.stdout ?? "") + (r.stderr ?? "");
    expect(out).toContain("http://");
    expect(out).not.toContain("https://");
  }, 90000);
});

describe("serve banner scheme", () => {
  test("https only when a cert and a key are both set", () => {
    expect(serveScheme({ cert: "CERT", key: "KEY" })).toBe("https");
    expect(serveScheme({ cert: "CERT" })).toBe("http");
    expect(serveScheme({ key: "KEY" })).toBe("http");
    expect(serveScheme({})).toBe("http");
    expect(serveScheme(undefined)).toBe("http");
    expect(serveScheme(null)).toBe("http");
  });
});
