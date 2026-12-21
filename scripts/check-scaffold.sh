#!/usr/bin/env bash
# Publish-path smoke test: pack both packages, install the tarballs in a temp
# directory, scaffold a project, and build it.
#
# This is the check that would have caught the 2.1.0 scaffold bug: the published
# create-tw-framework could not resolve the CLI because tw-framework's exports
# map did not expose ./package.json. Nothing in `bun test` exercises the packed
# tarballs, so the failure only appeared for users running `npx`.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

EXPECTED="$(node -e "console.log(require('./package.json').version)")"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

say() { printf '\n  %s\n' "$*"; }

say "1/6 building the CLI bundle"
(cd apps/cli && bun scripts/build-node.ts >/dev/null)

say "2/6 packing tw-framework@$EXPECTED"
(cd apps/cli && npm pack --silent --pack-destination "$WORK" >/dev/null)
TW_TGZ="$WORK/$(ls "$WORK" | grep '^tw-framework-' | head -1)"
[ -f "$TW_TGZ" ] || { echo "  no tw-framework tarball produced" >&2; exit 1; }

say "3/6 packing create-tw-framework@$EXPECTED"
(cd apps/create-tw-framework && npm pack --silent --pack-destination "$WORK" >/dev/null)
CREATE_TGZ="$WORK/$(ls "$WORK" | grep '^create-tw-framework-' | head -1)"
[ -f "$CREATE_TGZ" ] || { echo "  no create-tw-framework tarball produced" >&2; exit 1; }

say "4/6 installing the tarballs and scaffolding"
mkdir -p "$WORK/proj"
cd "$WORK/proj"
npm init -y >/dev/null 2>&1
npm install --silent --no-fund --no-audit "$TW_TGZ" "$CREATE_TGZ" >/dev/null 2>&1
./node_modules/.bin/create-tw-framework myapp >/dev/null 2>&1 || {
  echo "  create-tw-framework failed to scaffold" >&2
  ./node_modules/.bin/create-tw-framework myapp || true
  exit 1
}
[ -d myapp ] || { echo "  scaffold produced no project" >&2; exit 1; }

say "5/6 building the scaffolded project"
cd "$WORK/proj/myapp"
VERSION_OUT="$(node ../node_modules/tw-framework/dist/tw.mjs --version)"
echo "  tw --version: $VERSION_OUT"
case "$VERSION_OUT" in
  *"$EXPECTED"*) : ;;
  *) echo "  expected $EXPECTED in the version output" >&2; exit 1 ;;
esac
# Never swallow the build output. The first version of this script sent stdout
# to /dev/null, so when CI failed all it could say was "tw build failed" -- the
# reason was gone. Capture it and print the tail.
BUILD_LOG="$WORK/build.log"
if ! node ../node_modules/tw-framework/dist/tw.mjs build >"$BUILD_LOG" 2>&1; then
  echo "  tw build failed in the scaffolded project -- last 40 lines:" >&2
  tail -40 "$BUILD_LOG" >&2
  exit 1
fi
echo "  build ok ($(wc -l < "$BUILD_LOG") lines of output)"
# The scaffold's landing page is not necessarily .tw/index.html -- it depends on
# the routes the template ships. Assert that the build produced HTML at all.
if ! find .tw -name '*.html' -print -quit | grep -q .; then
  echo "  build produced no HTML under .tw/" >&2
  exit 1
fi
echo "  html files: $(find .tw -name '*.html' | wc -l)"

# The adapters ship as files next to the bundle (dist/adapters/), not as a
# package. resolvePkgDir() finds them through __TW_BUNDLE_DIR, so a layout
# change there breaks `tw adapter` without breaking the build. Generate one.
say "6/6 generating a deployment adapter"
ADAPTER_LOG="$WORK/adapter.log"
if ! node ../node_modules/tw-framework/dist/tw.mjs adapter node >"$ADAPTER_LOG" 2>&1; then
  echo "  tw adapter node failed -- the adapter files are not where the bundle looks. Output:" >&2
  tail -40 "$ADAPTER_LOG" >&2
  exit 1
fi
[ -f server.mjs ] || { echo "  tw adapter node produced no server.mjs" >&2; exit 1; }
echo "  server.mjs: $(wc -c < server.mjs) bytes"


# --- guards -----------------------------------------------------------------
# These catch regressions the build above cannot see.

say "guard 1/3 -- TypeScript is only imported lazily"
# A top-level `import ... from "typescript"` puts ~600 ms on every command,
# including `tw --version`. ts-loader.ts is the only module allowed to name it.
STRAY="$(cd "$ROOT" && grep -rn 'from "typescript"' packages apps --include=*.ts 2>/dev/null \
  | grep -v 'import type' | grep -v 'ts-loader\.ts' | grep -v '^packages/.*: *\*' || true)"
if [ -n "$STRAY" ]; then
  echo "  a module imports typescript at module scope -- this makes every command pay for it:" >&2
  echo "$STRAY" >&2
  exit 1
fi
echo "  no static typescript import outside ts-loader.ts"

say "guard 2/3 -- the CLI runs without typescript installed"
# getTS() loads it on demand, so anything that does not compile must work when
# the package is absent. This is also what caught the CJS import.meta bug.
# The CLI under test lives in ../node_modules/tw-framework, so that is where
# its typescript is installed. The scaffolded app has its own node_modules only
# when the template's pinned tw-framework version is on npm -- during a release
# it is not yet, so looking there found nothing and the guard could not run.
TSPKG="../node_modules/typescript"
TSHIDDEN="../node_modules/typescript.__hidden"
if [ -d "$TSPKG" ]; then
  mv "$TSPKG" "$TSHIDDEN"
  restore_ts() { [ -d "$TSHIDDEN" ] && mv "$TSHIDDEN" "$TSPKG"; }
  trap restore_ts EXIT
  if ! OUT="$(node ../node_modules/tw-framework/dist/tw.mjs --version 2>&1)"; then
    echo "  tw --version failed without typescript:" >&2; echo "$OUT" >&2; exit 1
  fi
  if ! node ../node_modules/tw-framework/dist/tw.mjs help >/dev/null 2>&1; then
    echo "  tw help failed without typescript" >&2; exit 1
  fi
  restore_ts
  trap - EXIT
  echo "  tw --version and tw help both work with typescript absent"
else
  echo "  typescript was not installed in the scaffolded project -- cannot test absence" >&2
  exit 1
fi

# guard 3/4 was "require(\"tw-framework/testing\") loads". It was removed: it
# passed even with the __filename fallback taken out of getTS(), because loading
# the module does not call getTS() -- only a server block does. A check that
# cannot fail is worse than no check.
#
# The CJS-only import.meta bug it was meant to catch is covered by guard 2 for
# the ESM bundle; for testing.cjs there is no reachable path to assert on today,
# because both public entry points (testPage, testRoute) take a rootDir and die
# earlier on packages/server/tw/testing/index.ts:159, which joins a
# node_modules/tw-framework/packages/... path that the tarball does not ship.
# Re-add a CJS check once that is fixed.

say "guard 3/3 -- tw --version timing (printed, never fails)"
# Not a gate: CI runners vary too much for a threshold to be meaningful here.
# The number is printed so a trend is visible in the log.
TIMES=""
for _ in 1 2 3 4 5; do
  S=$(date +%s%N); node ../node_modules/tw-framework/dist/tw.mjs --version >/dev/null 2>&1; E=$(date +%s%N)
  TIMES="$TIMES $(( (E-S)/1000000 ))"
done
echo "  tw --version ms:$TIMES"


say "guard -- testPage and testRoute work from the installed package"
# findCompiler() used to resolve the compiler at run time and missed in every
# published tarball, so testPage threw MODULE_NOT_FOUND for users while the
# repo's own tests stayed green (tw test sets TW_COMPILER_PATH). This runs the
# same call a user makes, against the installed package.
TESTPAGE_LOG="$WORK/testpage.log"
# Resolve the local tarball, not the registry copy the scaffold installs for
# itself -- the same `../node_modules` the build step above uses.
if ! node -e '
const { testPage, testRoute } = require(require("node:path").resolve("../node_modules/tw-framework/dist/testing.cjs"));
const path = require("node:path");
const root = process.cwd();
(async () => {
  const page = await testPage(root, "/");
  if (!page || page.status !== 200) throw new Error("testPage status " + (page && page.status));
  if (typeof page.html !== "string" || !page.html.length) throw new Error("testPage returned no html");
  const route = await testRoute(root, "GET", "/__no_such_route__");
  if (!route || typeof route.status !== "number") throw new Error("testRoute returned no status");
  console.log("  testPage 200 (" + page.html.length + " bytes), testRoute " + route.status);
})().catch(e => { console.error(e.message); process.exit(1); });
' >"$TESTPAGE_LOG" 2>&1; then
  echo "  testPage/testRoute failed from the installed package:" >&2
  tail -20 "$TESTPAGE_LOG" >&2
  exit 1
fi
cat "$TESTPAGE_LOG"


say "guard -- tw test runs without css-tree installed"
# css-tree is optional and the framework never declares it. The esbuild step
# that compiles a project's test files used to try to resolve it anyway, so any
# project without it could not run `tw test` at all.
#
# This runs from $WORK/proj, not myapp: that is where node_modules/tw-framework
# is the tarball just built. myapp gets the registry copy from
# create-tw-framework, and a test there would exercise the published package
# instead of this build. The import must be static -- a computed require() is
# left alone by esbuild and never reaches the code being tested.
mkdir -p "$WORK/proj/home" "$WORK/proj/tests"
[ -f "$WORK/proj/home/page.tw" ] || printf 'page { title "t" render static }\nh1 "hi"\n' > "$WORK/proj/home/page.tw"
cat > "$WORK/proj/tests/scaffold-smoke.test.ts" <<'TS'
import { test, expect } from "bun:test";
import { testPage, testRoute } from "tw-framework/testing";
test("testPage renders", async () => {
  const r = await testPage(process.cwd(), "/");
  expect(r.status).toBe(200);
});
test("testRoute answers", async () => {
  const r = await testRoute(process.cwd(), "GET", "/__no_such_route__");
  expect(typeof r.status).toBe("number");
});
TS
if [ -d "$WORK/proj/node_modules/css-tree" ]; then
  mv "$WORK/proj/node_modules/css-tree" "$WORK/proj/node_modules/css-tree.__hidden"
fi
TW_TEST_LOG="$WORK/tw-test.log"
if ! (cd "$WORK/proj" && node node_modules/tw-framework/dist/tw.mjs test >"$TW_TEST_LOG" 2>&1); then
  echo "  tw test failed without css-tree:" >&2
  tail -20 "$TW_TEST_LOG" >&2
  exit 1
fi
grep -E "pass, |fail" "$TW_TEST_LOG" | tail -1
if [ -d "$WORK/proj/node_modules/css-tree.__hidden" ]; then
  mv "$WORK/proj/node_modules/css-tree.__hidden" "$WORK/proj/node_modules/css-tree"
fi

printf '\n  scaffold OK -- create-tw-framework@%s, tw %s, build + adapter succeeded\n\n' "$EXPECTED" "$EXPECTED"
