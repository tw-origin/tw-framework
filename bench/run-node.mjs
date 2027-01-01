/**
 * Node bench runner.
 *
 *   node bench/run-node.mjs
 *
 * The same benches as `bun bench/run.ts`, run under `node`. Node 20 cannot
 * import a .ts file, so each bench is bundled with esbuild first and the
 * numbers come from that bundle. Results go to bench/results/results-node.json
 * -- the Bun run owns results.json.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const BENCHES = ["compile.bench.ts", "render.bench.ts", "routes.bench.ts", "cache.bench.ts", "cli-cold-start.bench.ts"];
const tmpDir = join(here, ".node-tmp");

mkdirSync(tmpDir, { recursive: true });
const results = {};

for (const b of BENCHES) {
  console.log(`\n== bench/${b} (node) ==`);
  const outfile = join(tmpDir, b.replace(/\.ts$/, ".mjs"));
  await esbuild.build({
    entryPoints: [join(here, b)],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    outfile,
    // css-tree is an optional dynamic import; it is not installed in every
    // checkout and the benches do not need it.
    external: ["css-tree"],
    // Bun-only field the benches use to find the repo root.
    define: { "import.meta.dir": JSON.stringify(here) },
    logLevel: "silent",
  });

  const p = spawnSync("node", [outfile], { cwd: root, encoding: "utf-8" });
  const out = (p.stdout ?? "").trim();
  const err = (p.stderr ?? "").trim();
  console.log(out);
  if (err) console.error(err);
  if (p.status !== 0) {
    console.error(`bench/${b} FAILED on node (exit ${p.status})`);
    process.exit(1);
  }
  for (const line of out.split("\n")) {
    const m = line.match(/^RESULT (\S+) (\d+)$/);
    if (m) results[m[1]] = Number(m[2]);
  }
}

rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(join(here, "results"), { recursive: true });
writeFileSync(
  join(here, "results", "results-node.json"),
  JSON.stringify({ ranAt: new Date().toISOString(), runtime: "node", metrics: results }, null, 2) + "\n",
);
console.log(`\nwrote bench/results/results-node.json (${Object.keys(results).length} metrics)`);
