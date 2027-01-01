/** tw adapter <name> — generate deployment adapter files into the app. */

import { join, resolve } from "node:path";
import { existsSync, readdirSync, readFileSync } from "node:fs";

export async function adapterCommand(): Promise<void> {
  const args = process.argv.slice(3);
  const rootDir = process.cwd();

  // Locate the adapters package: node_modules/@tw/adapters (symlinked in dev,
  // bundled into dist/tw.mjs in the published CLI).
  const candidates = [
    resolve(rootDir, "node_modules", "@tw", "adapters", "tw", "index.ts"),
    resolve(rootDir, "node_modules", "@tw", "adapters", "tw", "index.js"),
  ];
  let adaptersMod: any = null;
  let via = "";
  for (const c of candidates) {
    if (existsSync(c)) {
      adaptersMod = await import(c);
      via = c;
      break;
    }
  }
  if (!adaptersMod) {
    try {
      adaptersMod = await import("@tw/adapters");
      via = "@tw/adapters";
    } catch {
      adaptersMod = null;
    }
  }

  if (!adaptersMod) {
    console.log("\n  tw adapter — deployment adapters\n");
    console.log("  Adapters package (@tw/adapters) not found.");
    console.log("  Install the framework: bun add tw-framework  (or use the monorepo).\n");
    process.exit(1);
  }

  const list = adaptersMod.listAdapters();

  if (args.length === 0 || args[0] === "list" || args[0] === "--help" || args[0] === "-h") {
    console.log("\n  tw adapter <name> — generate deployment adapter files\n");
    for (const a of list) {
      console.log(`    ${a.name.padEnd(8)} ${a.description}`);
      console.log(`    ${"".padEnd(8)} files: ${a.files.map((f: any) => f.to).join(", ")}`);
    }
    console.log("");
    return;
  }

  const name = args[0];
  if (!adaptersMod.ADAPTERS?.[name]) {
    console.log(`  Unknown adapter "${name}". Available: ${list.map((a: any) => a.name).join(", ")}\n`);
    process.exit(1);
  }

  // An adapter that cannot run a server silently drops every .twm API route:
  // `tw build` reports "APIs: 1 routes", then GET /api/ping answers 404 from
  // the generated server. Say so before the files are written.
  // vercel is not on this list: it writes a serverless config (functions +
  // rewrites + api/tw-server.ts) when the build summary says the app has SSR
  // pages, .twm API routes or middleware. It only falls back to the static
  // config when there is no summary yet.
  if (name === "vercel") {
    const summary = adaptersMod.readBuildSummary?.(rootDir) ?? null;
    if (!summary) {
      console.log("\n  ! no .tw/build-summary.json -- run `tw build` first.");
      console.log("    Without it the static config is written, and an app with SSR pages,");
      console.log("    .twm API routes or middleware would answer 404 on Vercel.\n");
    } else if (adaptersMod.needsServer?.(summary)) {
      console.log("\n  serverless config: SSR pages, .twm API routes and middleware run as a function.\n");
    }
  }

  const STATIC_ONLY = new Set([
    "node", "deno", "cloudflare", "netlify", "github-pages", "firebase",
    "aws", "digitalocean", "render", "nginx", "caddy", "static",
  ]);
  if (STATIC_ONLY.has(name)) {
    const apiRoots = [join(rootDir, ".tw", "api"), join(rootDir, "api")];
    let apiCount = 0;
    const countTwm = (dir: string) => {
      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) countTwm(full);
        else if (entry.name === "route.twm") apiCount++;
      }
    };
    for (const r of apiRoots) countTwm(r);
    // Pages that render per request are not prebuilt either, so a static
    // adapter 404s them as well.
    let ssrCount = 0;
    const countSsr = (dir: string) => {
      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) { countSsr(full); continue; }
        if (entry.name !== "page.tw") continue;
        const src = readFileSync(full, "utf-8");
        const m = src.match(/render\s+(ssr|stream|csr|ppr)\b/);
        if (m) ssrCount++;
      }
    };
    countSsr(join(rootDir, "home"));
    if (apiCount > 0 || ssrCount > 0) {
      const parts: string[] = [];
      if (ssrCount > 0) parts.push(ssrCount + " page" + (ssrCount === 1 ? "" : "s") + " rendered per request");
      if (apiCount > 0) parts.push(apiCount + " API route" + (apiCount === 1 ? "" : "s"));
      console.log("\n  ! " + parts.join(" and ") + " will not be served by the " + name + " adapter.");
      console.log("    It packages the static build only, so those routes answer 404.");
      console.log("    Use `tw adapter bun` (or the Dockerfile) if they must run.\n");
    }
  }

  const written = adaptersMod.generateAdapter(name, rootDir);
  console.log(`\n  ${via ? "" : ""}Generated ${name} adapter:\n`);
  for (const w of written) console.log("    OK " + w.replace(rootDir + "/", ""));
  console.log("\n  Next steps:");
  for (const s of adaptersMod.ADAPTERS[name].nextSteps) console.log("    $ " + s);
  console.log("");
}
