import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { request } from "node:http";

// `tw dev` rendered a `render csr` page as full HTML while `tw build` ships an
// empty shell plus __tw_csr_<key>.js. What you saw in dev was not what shipped.
//
// Same caveats as dev-notfound: go through node:http (bunfig preloads
// happy-dom, which replaces global fetch) and use host "localhost" (tw dev
// binds ::1).

const CLI = join(import.meta.dir, "..", "apps", "cli", "tw", "bin.ts");

function project(pages: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "tw-dev-csr-"));
  writeFileSync(join(dir, "tw.config.ts"), `export default { name: "devcsr" };\n`);
  for (const [rel, src] of Object.entries(pages)) {
    const full = join(dir, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, src);
  }
  return dir;
}

function get(port: number, path: string, timeoutMs = 5000): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "localhost", port, path, method: "GET", timeout: timeoutMs }, (res) => {
      let b = "";
      res.on("data", (d) => { b += d; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b }));
    });
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
    req.on("error", reject);
    req.end();
  });
}

async function waitFor(port: number, ms = 40000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { await get(port, "/", 1500); return true; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

const CSR_PAGE = 'page { title "C" render csr }\n\nh1 "csr-page"\n';
const SSR_PAGE = 'page { title "S" render ssr }\n\nh1 "ssr-page"\n';

describe("render csr in tw dev", () => {
  test("dev serves the empty shell and the markup bundle", async () => {
    const root = project({ "home/page.tw": CSR_PAGE });
    const port = 3800 + Math.floor(Math.random() * 150);
    const child = Bun.spawn([process.execPath, CLI, "dev", "--port", String(port)], { cwd: root, stdout: "ignore", stderr: "ignore" });
    try {
      if (!(await waitFor(port))) throw new Error("dev did not start");
      const page = await get(port, "/");
      expect(page.status).toBe(200);
      expect(page.body).not.toContain("csr-page");
      const m = /src="(\/__tw_csr_[^"]+\.js)"/.exec(page.body);
      expect(m).not.toBeNull();
      const js = await get(port, m![1]);
      expect(js.status).toBe(200);
      expect(js.body).toContain("csr-page");
    } finally {
      try { child.kill("SIGKILL"); } catch { /* gone */ }
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  test("an ssr page is still the full HTML", async () => {
    const root = project({ "home/page.tw": CSR_PAGE, "home/ssr/page.tw": SSR_PAGE });
    const port = 3800 + Math.floor(Math.random() * 150);
    const child = Bun.spawn([process.execPath, CLI, "dev", "--port", String(port)], { cwd: root, stdout: "ignore", stderr: "ignore" });
    try {
      if (!(await waitFor(port))) throw new Error("dev did not start");
      const page = await get(port, "/ssr");
      expect(page.status).toBe(200);
      expect(page.body).toContain("ssr-page");
      expect(page.body).not.toMatch(/__tw_csr_/);
    } finally {
      try { child.kill("SIGKILL"); } catch { /* gone */ }
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  test("an edit gives a new bundle", async () => {
    const root = project({ "home/page.tw": CSR_PAGE });
    const port = 3800 + Math.floor(Math.random() * 150);
    const child = Bun.spawn([process.execPath, CLI, "dev", "--port", String(port)], { cwd: root, stdout: "ignore", stderr: "ignore" });
    try {
      if (!(await waitFor(port))) throw new Error("dev did not start");
      const first = await get(port, "/");
      const k1 = /src="(\/__tw_csr_[^"]+\.js)"/.exec(first.body)?.[1];
      expect(k1).toBeTruthy();

      writeFileSync(join(root, "home", "page.tw"), 'page { title "C" render csr }\n\nh1 "csr-edited"\n');
      const second = await get(port, "/");
      const k2 = /src="(\/__tw_csr_[^"]+\.js)"/.exec(second.body)?.[1];
      expect(k2).toBeTruthy();
      expect(k2).not.toBe(k1);
      const js = await get(port, k2!);
      expect(js.body).toContain("csr-edited");
    } finally {
      try { child.kill("SIGKILL"); } catch { /* gone */ }
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);
});
