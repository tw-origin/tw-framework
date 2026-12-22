/**
 * CLI cold start: how long `tw --version` takes from the built bundle.
 *
 * The other benches import the compiler from source, so they never touch
 * dist/tw.mjs. A top-level `import "typescript"` in the CLI once took
 * `tw --version` from 1091 ms to 2226 ms and every bench stayed green.
 *
 * It spawns `node`, not process.execPath: run.ts launches this file with bun, so
 * execPath is the bun binary, while the bundle's shebang is `#!/usr/bin/env node`
 * and that is what users run. Bun starts the same bundle about 40% faster.
 *
 * Prints: human lines + `RESULT cli.version_per_sec <n>` (parsed by run.ts).
 *
 * Report-only: this metric is deliberately absent from baselines.json. run.ts
 * only checks metrics listed there, so nothing gates on it yet. A threshold
 * belongs on a CI-measured number, not one taken in a sandbox.
 */
const { spawnSync } = await import("node:child_process");
const { existsSync } = await import("node:fs");
const { join } = await import("node:path");

const root = join(import.meta.dir, "..");
const entry = join(root, "apps", "cli", "dist", "tw.mjs");

if (!existsSync(entry)) {
  console.error(`  missing ${entry}\n  run: cd apps/cli && bun scripts/build-node.ts`);
  process.exit(1);
}

const nodeProbe = spawnSync("node", ["--version"], { encoding: "utf-8" });
if (nodeProbe.status !== 0) {
  console.error("  `node` is not on PATH; the CLI cold start is measured under node");
  process.exit(1);
}
const NODE_VERSION = nodeProbe.stdout.trim();

const WARMUP = 3;
const RUNS = 15;

function once(): number {
  const t = performance.now();
  const r = spawnSync("node", [entry, "--version"], { encoding: "utf-8" });
  const ms = performance.now() - t;
  if (r.status !== 0) {
    console.error("  tw --version failed:", (r.stderr || "").split("\n")[0]);
    process.exit(1);
  }
  return ms;
}

for (let i = 0; i < WARMUP; i++) once();

const samples: number[] = [];
for (let i = 0; i < RUNS; i++) samples.push(once());

samples.sort((a, b) => a - b);
const pick = (p: number) => samples[Math.min(samples.length - 1, Math.floor(samples.length * p))];
const median = pick(0.5);

console.log(`  runs ${RUNS} (+${WARMUP} warm-up), node ${NODE_VERSION}`);
console.log(`  min ${samples[0].toFixed(0)} ms   p25 ${pick(0.25).toFixed(0)} ms   median ${median.toFixed(0)} ms   p75 ${pick(0.75).toFixed(0)} ms`);
console.log(`  cli.version_per_sec ${Math.round(1000 / median)}   (higher is better)`);

console.log(`RESULT cli.version_per_sec ${Math.round(1000 / median)}`);
