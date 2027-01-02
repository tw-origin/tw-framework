# Benchmarks

What the framework's own hot paths cost, measured on one machine, on both
runtimes.

This is **not a comparison**. There are no other frameworks in this document,
and no "faster than" claims anywhere — the numbers below say what this code
does on this hardware, nothing more.

---

## The machine

| | |
|---|---|
| CPU | Intel(R) Xeon(R) Processor, 1 core |
| RAM | 2 038 996 kB (~1.9 GiB) |
| OS | Linux 6.18.0-agentenv-nestedvirt |
| Bun | 1.5.0 |
| Node | v20.20.2 |
| Commit | `ac68abc` |
| Date | 2027-01-02 (UTC) |

## The commands

```bash
bun bench/run.ts          # Bun numbers -> bench/results/results.json
node bench/run-node.mjs   # Node numbers -> bench/results/results-node.json
```

Both print the same human lines and the same machine-readable protocol:

```
compile: 2000 pages in 834ms -> 2398 pages/sec
RESULT compile.pages_per_sec 2398
```

`node bench/run-node.mjs` bundles each bench with esbuild first (Node 20
cannot import a `.ts` file) and runs the bundle with `node`.

## The numbers

| Metric | Bun 1.5.0 | Node 20.20.2 | What it measures |
|--------|-----------|--------------|------------------|
| `compile.pages_per_sec` | 2 398 | 2 449 | `compileSync` throughput on a representative page |
| `render.miss_per_sec` | 4 875 | 3 539 | the full render pipeline with a unique cache key per render — every one a true MISS |
| `render.hit_per_sec` | 254 649 | 375 395 | `render()` served from the cache |
| `routes.matches_per_sec` | 114 992 | 399 851 | `matchRoute` over a generated 1000-route tree |
| `cache.resolve_per_sec` | 1 995 395 | 5 860 056 | `extractCacheDirective` + `resolveCache` with profiles hoisted |
| `cache.inval_sweep_per_sec` | 2 825 823 | 5 236 240 | `revalidateTag` sweeps over a populated render cache |
| `cli.version_per_sec` | 7 | 7 | `tw --version` from the built bundle (median ~136 ms Bun, ~141 ms Node) |

These are **one machine's numbers**. Re-run the two commands above to measure
your own — a laptop, a CI runner and a shared container will all differ.

## How to read it

- **The two columns are not the same setup.** Bun runs the `.ts` bench source
  directly. Node 20 cannot import TypeScript, so its numbers come from an
  **esbuild-bundled copy** of the same source (`platform: node`, `format: esm`,
  `target: node20`). Treat the columns as "each runtime as you would actually
  run it", not as a controlled A/B.
- Every bench builds its own fixture and runs in its own process. The
  methodology, the metric definitions and the regression gate are in
  [bench/README.md](../bench/README.md).
- `bun bench/run.ts --check` compares against `bench/baselines.json` and fails
  when a metric falls more than 25% below its recorded value.

## Client runtime size

Measured on the same commit, from a built project that ships the client
runtime (an interactive page):

| File | Size |
|------|------|
| `.tw/__tw_runtime.js` | 10 091 bytes (~10 KB) |

That is the whole client runtime — no framework chunk, no vendor bundle. This
number does not depend on the runtime: it is a build artefact.

## Zero JavaScript on a static page

A page with `render static` and nothing interactive builds to HTML with **no
`<script>` tag at all**:

```
grep -c "<script" .tw/index.html   ->  0
ls .tw/                            ->  build-summary.json  index.html
```

No runtime file is written for that build, so there is nothing to load.
Pages that do have events or state get the runtime script — and the size in
the table above.

---

## Related

- [bench/README.md](../bench/README.md) — the suite, the metrics, the gate
- [render-modes.md](./render-modes.md) — which mode ships client JS
