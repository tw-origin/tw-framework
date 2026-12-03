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

printf '\n  scaffold OK -- create-tw-framework@%s, tw %s, build + adapter succeeded\n\n' "$EXPECTED" "$EXPECTED"
