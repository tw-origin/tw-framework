# TW Framework — CI Workflows

This document covers one thing completely: the GitHub Actions workflows in
`.github/workflows/` — what runs on every push and pull request.

One file is one check. Each workflow has its own `name:`, runs on a push to
`main` / `master` and on every pull request, and has a single job.

---

## The workflows

| File | What it runs |
|---|---|
| `typecheck.yml` | `bun run lint` — the full TypeScript check of every package |
| `test.yml` | `bun test` — the complete unit/integration suite |
| `evals.yml` | `bun evals/run.ts` — outcome / scale / invariant / fuzz |
| `bench.yml` | builds the node bundle, then `bun bench/run.ts --check` (25% tolerance vs the baselines) |
| `errors-json.yml` | regenerates `errors.json` and checks its count against the registry |
| `node-bundle.yml` | Node 20: builds the node bundle, then `node apps/cli/dist/tw.mjs --version` and `help` |
| `browser-e2e.yml` | Node 20: installs Chromium, runs `node scripts/browser-e2e.mjs` |
| `strategy-matrix.yml` | the supported-combination matrix: unit test, then `tw doctor` for each combo, exit 3 and exit 2 |
| `scaffold.yml` | Node 20: `bash scripts/check-scaffold.sh` — packs both packages, scaffolds a project, builds it |
| `css-tokens.yml` | `bun scripts/check-tss-tokens.ts` — examples and scaffolds emit only real CSS properties |
| `docs-drift.yml` | `bun scripts/check-docs-drift.ts` — no stale doc line, every emitted code documented |
| `examples-build.yml` | Node 20: builds the node bundle, then `tw build` for every example |
| `serve-smoke.yml` | Node 20: builds the node bundle, then serves `examples/hello-tw` on port 8123 and fetches it |

`release.yml` is separate: it runs on a tag push (and `workflow_dispatch`),
publishes both packages to npm and is gated by the `npm-release` environment.

Every workflow starts the same way: `actions/checkout@v7`, `oven-sh/setup-bun@v2`
with Bun 1.5.0, `bun install`. The workflows that need Node add
`actions/setup-node@v7` with Node 20.

## Building the node bundle

`bench.yml`, `node-bundle.yml`, `examples-build.yml` and `serve-smoke.yml` read
`apps/cli/dist/tw.mjs`, so each of them runs
`cd apps/cli && bun scripts/build-node.ts` before its own steps — the bundle is
built from the checkout, not taken from what happens to be committed.
`scaffold.yml` builds it itself.

## What Is NOT in CI

The browser E2E suite (doc 162) and the load test (doc 161) are run locally on
demand; they require a browser binary and a live server respectively. CI's
contract is: types, tests, evals, benchmarks, the node bundle and the packaged
scaffold.

## Working With the Pipeline

- **Which branches**: every push and every pull request run every workflow — no partial runs.
- **Fail fast**: a red typecheck skips nothing — fix it before reviewing the rest.
- **Runtime pinning**: jobs run on the pinned Bun and Node 20 images; a local green with a different runtime does not override a red pipeline.

## Adding a Check

Add a new file, one job:

```yaml
name: Load test

on:
  push:
    branches: [main, master]
  pull_request:

jobs:
  load-test:
    name: Load test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7

      - uses: oven-sh/setup-bun@v2
        with:
          bun-version: 1.5.0

      - name: Install dependencies
        run: bun install

      - name: Load test (against a served fixture)
        run: |
          bun apps/cli/tw/bin.ts serve --port 8080 &
          sleep 3
          bun scripts/loadtest.ts --url http://localhost:8080 --total 200 --concurrency 10
```

Keep it self-contained: the workflow must stay green from a clean checkout with
no manual setup.

## Local Mirror

Run the same checks the pipeline runs before pushing:

```bash
bash scripts/typecheck.sh
bun test
bun evals/run.ts
cd apps/cli && bun scripts/build-node.ts && node dist/tw.mjs --version
bun bench/run.ts --check
bun scripts/check-docs-drift.ts
bash scripts/check-scaffold.sh
```

If these pass locally, CI will be green — the pipeline contains no
environment-specific magic.
