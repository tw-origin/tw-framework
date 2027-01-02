# Changelog

Notable changes to TW Framework. The format follows
[Keep a Changelog](https://keepachangelog.com/), and the project uses
[Semantic Versioning](https://semver.org/).

## [2.4.1]

A patch release. `tw plugin audit` reads code now — a string or a comment that
merely mentions `eval(` is no longer reported. The signal streaming docs carry
measured numbers for the memory one connection costs and for how many signals
a `?s=` request can list, and the benchmark numbers were re-measured on Bun
1.5.0.

```bash
npm install tw-framework@2.4.1
```

### Fixed

- `tw plugin audit` masked strings and comments before scanning, so `eval(`,
  a URL or a route path written inside a string (or a comment) is not a
  finding. Line numbers are unchanged.
- `renderServerComponent` and `streamServerComponent` read the `<tw-island>`
  wrapper the code generator writes (`data-tw-island`, `data-tw-props`). The
  old regex expected attributes that are never emitted, so the islands list was
  always empty, `clientComponents` was 0 and the hydration script was never
  emitted. The props attribute is unescaped, and `data-tw-defer` sets the
  hydration strategy to `visible`.
- The build report's "vs" lines are gone: the comparison type, its generator
  and the printed lines were removed — the report shows TW's own numbers only.

### Changed

- `docs/signal-streaming.md`: memory per open stream is measured — about 5–10 KB
  per connection (100 connections +504 kB, 300 +2.5 MB, 400 +3.7 MB) — and the
  `?s=` ceiling is measured too: a 15 344-byte query works (465 names of 32
  characters), 466 answers `431`.
- `docs/benchmarks.md`: numbers re-measured on Bun 1.5.0 at commit `ac68abc`.
- The remaining comments and docs that named another framework were reworded
  to describe the behaviour instead.

## [2.4.0]

A minor release. Plugins become something you can review and compose: `tw
plugin audit` reads the source of the enabled plugins, a plugin can declare
what it needs with `needs`, plugins can depend on each other, and the
`plugins` array in `tw.config.ts` is the only switch. `signalStream` gets a
per-signal guard hook and a typed config section. `render csr` pages ship an
empty shell with the markup in its own JS file, in development too. `tw check`
reports an import that never resolved, the error reference covers every code
the compiler can emit, and the build moves to Bun 1.5.0 with esbuild 0.28.2.

```bash
npm install tw-framework@2.4.0
```

### Added

- **`tw plugin audit`** reads the source of the enabled plugins and lists
  `eval`, `child_process`, `process.env`, network calls, filesystem writes,
  base64 and public `registerRoute` paths with `file:line` and a severity.
  `--strict` exits 1 on a HIGH finding.
- **`needs` on a plugin** — `env:NAME`, `net:host`, `fs:read`, `fs:write`,
  `route:/path`. A declared env var that is not set warns at load, and the
  audit compares the declaration with the source.
- **Plugin dependencies** — `dependencies: ["name"]` loads a plugin after the
  plugins it needs; a missing dependency or a cycle stops the build.
- **`signalStream.guard(name, request)`** — a per-signal access check that
  runs once per connection; a denied signal is left out of the snapshot and of
  later updates.
- **`signalStream` is a typed config section** — `maxClients`, `maxHistory`,
  `clientWrites`, `guard`; a typo is a config error.
- **`render csr` ships an empty shell** — the markup lives in
  `__tw_csr_<hash>.js`, and `tw dev` serves the same shell and bundle.
- **Assignment statements inside a loop body** run in the evaluator.
- **A page's imported helper and constant** work on `render ssr` pages and at
  serve time, not only in the build.
- **`docs/cache-internals.md`** — where the server cache lives, its caps, and
  what multiple workers mean for it.
- **Every emitted diagnostic code has an entry** in `docs/error-reference.md`
  (60 were missing), and a CI check fails when one loses its section.
- **`tw plugin audit` host detection** reads `fetch(...)`, `new URL(...)`,
  `http.get`, `https.get`, `http.request` and a `hostname:` option.

### Changed

- **The `plugins` array in `tw.config.ts` is the only switch.** The `plugins/`
  folder is no longer scanned; an unlisted file is not loaded and is named in a
  warning, with one summary line saying who loaded and who did not.
- `tw plugin list` shows `.js` and `.mjs` plugins and a plugin's declared
  `needs`; `tw help` lists every plugin command.
- `tw check` resolves the page's imports, so TW096/TW098 now fire there the
  same as in `tw build`.
- Diagnostic table messages match what the checker emits, and a code that two
  rules shared now names one rule (TW011, TW035, TW022, TW023, TW024, TW031).
- `tw dev` reports a busy port on Node instead of a raw stack trace, and
  reloads a plugin when its file changes.
- `tw plugin audit` reads the route path from `registerRoute(method, path,
  handler)` and checks the plugin's own `routes` array.
- The `@tw/client-safe` marker is documented as `lib/*.ts` only — a
  `*.server.*` file is server-only by its name.
- **esbuild 0.28.2** (from 0.21.5), and `ws` 8.23.4.
- **Bun 1.5.0** in both workflows, `actions/checkout@v7` and
  `actions/setup-node@v7`.
- `docs/benchmarks.md` records measured numbers for Bun and Node, the client
  runtime size and the zero-script static page.
- The Vercel adapter writes the serverless config (a function plus a rewrite,
  with `api/tw-server.ts`) when the build has SSR pages, API routes or
  middleware; `tw adapter vercel` says when it had no build summary to choose
  from.
- Docs for workers: `server.workers` / `server.cluster` only switches on Bun's
  `reusePort` — no worker processes are spawned, and the flag is Bun-only.

### Fixed

- The signal value cap is measured in UTF-8 bytes, as its message said.
- The server-data load test timed out: the test stopped reading the server's
  stdout, the pipe buffer filled and the server blocked on its log line.
- The `tw plugin audit` route finding read the method as the path.
- `tw check` reported an import that never resolved as a clean page.
- `tw dev` on Node answered an unhandled `EADDRINUSE`.

## [2.3.0]

A minor release. TSS diagnostics now reach `tw build` and `tw dev`, not just
`tw check`, and a `(` that is never closed is reported as `TW320`. `tw build`
takes `--ignore` like `tw check`, a stylesheet shared by several pages no longer
repeats its warning once per page, and a declaration can continue across lines.
The blog, dashboard and minimal scaffolds and the webhook-log example are now
full starters.

```bash
npm install tw-framework@2.3.0
```

### Added

- **Multi-line TSS values.** A declaration continues onto the next line when the
  line before it ends with `,`, leaves a `(` open, or ends with `\`.
- **`TW320`:** a `(` that is never closed keeps the value open to the end of the
  block and swallows the declarations after it.
- **`TW321`:** a client JS file that could not be minified says so instead of
  quietly emitting the unminified source.
- **`tw build --ignore TW054,TW046`** silences a warning code, with the same
  syntax as `tw check`.

### Changed

- `TW318`, `TW319` and `TW320` are reported by `tw build` and `tw dev`, not only
  `tw check`.
- A stylesheet imported by several pages reports its warning once per build.
- `tw test` no longer builds a compiler bundle it never used; the Node path is
  about a third faster.
- The bench suite measures CLI cold start (`tw --version` from the built
  bundle).

### Fixed

- `safeJsonParse` called itself instead of `JSON.parse` in three places, so it
  never parsed anything.
- `uppercase` was a bare token in nine example stylesheets and one scaffold
  template, so no `text-transform` was ever emitted.
- An inline style block's warning now carries the page's path.

## [2.2.0]

A minor release. `tw check` now reports a TSS token that is neither a shorthand
nor a CSS property, and points at the line you wrote rather than the generated
CSS. TypeScript is a declared dependency instead of three bundled copies, which
takes the tarball from 6.35 MB to 1.76 MB. Two testing bugs are fixed:
`testPage` threw in every installed package, and `tw test` could not run without
`css-tree`.

```bash
npm install tw-framework@2.2.0
```

### Added

- **`TW318`: a TSS token that is neither a shorthand nor a CSS property is now
  reported.** It used to compile to a declaration the browser silently drops --
  `fd column` became `fd: column`, which does nothing. `tw check` now warns and
  suggests the token that was meant, from a small alias map: `fd` -> `fx-d`,
  `radius` -> `br`, `list` -> `list-style`. It is a warning and does not break a
  build, because a project may legitimately use a property newer than the
  property list shipped here.

### Changed

- **`tw check` reports the `.tss` line, not the compiled one.** `TW310` and
  `TW318` used to point at a line in the generated CSS: nesting flattens and
  multi-line rules collapse, so a declaration written on source line 3 was
  reported at 1:41. Both now carry the original line and column. When a finding
  cannot be matched back to a source declaration the message says so, rather
  than showing a compiled position that looks like a source one.

- **TypeScript is a dependency now, not three bundled copies.** `tw-framework`
  shipped `tw.mjs`, `tw-server.mjs` and `testing.cjs` with TypeScript inlined
  into each one -- 9.5 MB, roughly 78% of every file. It is now `--external` and
  declared at `~5.9.3`, so npm installs one copy and node resolves it.

  | | before | after |
  |---|---|---|
  | tarball, packed | 6.35 MB | 1.76 MB |
  | tarball, unpacked | 36.75 MB | 8.37 MB |
  | installed | 47 MB | 41 MB |

  The 78% figure is the **download** size only. The installed footprint moves
  far less, because TypeScript occupies ~23 MB on disk either way; the win is
  that it is no longer shipped three times.

- **The CLI loads TypeScript only when it needs it.** Externalising it exposed a
  top-level import that put TypeScript's parse on every command. `getTS()` now
  loads and caches it on first use.

  | | before | after |
  |---|---|---|
  | `tw --version` | 1091 ms | 270 ms |
  | `tw help` | 1224 ms | 324 ms |

  Both measured in one session, five runs each, median. The scaffold guard prints
  a different figure (about 420-460 ms) because it runs inside a freshly
  extracted temp directory where the filesystem cache is cold; the comparison
  above is the meaningful one, both sides measured the same way.

### Fixed

- **Examples and the blog scaffold emitted CSS the browser drops.** They used
  tokens that are not shorthands -- `fd`, `list`, `radius` -- which compiled to
  `fd: ...` and similar. They now use the real shorthands (`fx-d`, `list-style`,
  `br`). Two `c-inherit none` declarations, which also did nothing, were removed.
  Projects created from the blog template of `create-tw-framework` carried
  `radius 8px`; the other templates were not affected.

- **`testPage` threw in every installed package.** `tw-framework/testing` looked
  for the compiler at run time and, inside an installed package, resolved it to
  `<project>/compiler/tw/index.ts`, which is not in the tarball. `testPage` failed
  with "Cannot find module" from 2.0.0, where `tw-framework/testing` first
  shipped, through 2.1.1, and `tw test` failed the same way outside the monorepo.
  The compiler is already bundled into `testing.cjs`,
  so it is imported directly, and the scaffold smoke test now calls `testPage` and
  `testRoute` on every push.

- **`tw test` failed in any project without `css-tree`.** `tw test` bundles each
  test file with esbuild and tried to resolve `css-tree`, an optional dependency,
  so it stopped with `Could not resolve "css-tree"` in an installed package
  whose project did not have it. It is external now, like `esbuild` and
  `bun:test`; the compiler already skips its value check when `css-tree` is
  absent. The scaffold smoke test now runs `tw test` without `css-tree`.

### Internal

- The scaffold smoke test runs on every push and no longer discards the build
  output when it fails, so the reason is in the log.
- CI fails if any example or scaffold template emits a `TW318`.
- Dependabot uses the `bun` ecosystem, with patch and minor groups, and ignores
  `typescript` (minor and major), `mdn-data`, `esbuild`, and `@types/node`
  (major).
- A test asserts the `mdn-data` version in `package.json`, the generator's
  `MDN_VERSION` and the generated file's header all agree.

### Note

Serverless adapters (`tw-framework/server` on Vercel and similar) resolve
TypeScript from `node_modules` at runtime, so the deployed function bundle now
has to include it. How much that adds to a function's size has not been
measured.

## [2.1.1]

A patch release. `create-tw-framework@2.1.0` could not scaffold a project at
all; that is fixed here. No other behaviour changes.

```bash
npm install tw-framework@2.1.1
```

### Fixed

- **`create-tw-framework` failed with `ERR_PACKAGE_PATH_NOT_EXPORTED`.**
  `create.mjs` resolves the CLI with `require.resolve("tw-framework/package.json")`,
  but `tw-framework`'s `exports` map listed only `.`, `./server` and `./testing`,
  so the subpath was refused and the scaffold exited with "Could not resolve the
  tw-framework CLI". `./package.json` is now exported. Anyone who ran
  `npx create-tw-framework` against 2.1.0 got no project; use 2.1.1.

### Added

- **A scaffold smoke test in the release path.** `scripts/check-scaffold.sh`
  packs both packages, installs the tarballs into a temp directory, runs
  `create-tw-framework`, asserts a project appears, checks that `tw --version`
  reports the expected version, and builds it. Nothing in `bun test` exercises
  the packed tarballs, which is why the 2.1.0 failure only showed up for users.

### Diagnostics — severity reference

Checked against `packages/compiler/tw/diagnostics/codes.ts`.

| code | severity | what it catches | since |
|---|---|---|---|
| TW306 | **error** | a declaration in a `.css` file has no colon | 2.1.0 |
| TW307 | **error** | a declaration has an empty value | 2.1.0 |
| TW308 | warning | an unrecognized at-rule | 2.1.0 |
| TW310 | warning | a value does not match the property's grammar (needs `css-tree`) | 2.1.0 |
| TW311 | warning | a private key or AWS key pair in a client-reachable module | 2.1.0 |
| TW312 | warning | a live-looking key (`sk_live_`, `ghp_`, `xoxb-`, JWT) | 2.1.0 |
| TW313 | warning | a secret-named export holding a literal | 2.1.0 |
| TW314 | warning | a server-only env var read in client-reachable code | 2.1.0 |
| TW315 | warning | a server-only package in the client graph | 2.1.0 |
| TW316 | info | `@tw/client-safe` on a file carrying a secret-shaped value | 2.1.0 |
| TW317 | warning | a secret env value found verbatim in the client bundle | 2.1.0 |

## [2.1.0]

A minor release on top of 2.0.5. It adds two CSS validation passes, a
client-safe security scan and eleven diagnostic codes, and it fixes four
behaviours where `tw dev` disagreed with `tw serve`. Error stacks now point at
the file you wrote instead of the loader's temp name.

### Fixed

- **`tw dev` page-level imports.** A page importing from `lib/` and using the
  binding inside `server { }` answered 500 in dev while the build succeeded.
  Dev resolved only block-local imports, so the name was unbound at run time.
  Both paths now share `resolveBlockImports()`.
- **`tw dev` unenumerated params.** A dynamic route whose `params.twm` does not
  enumerate the requested value rendered in dev but 404'd in serve. Both call
  the same `isUnenumeratedParam()`.
- **`tw dev` `notFound()`.** A block calling `notFound()` was treated as a
  server error and answered 500. It now answers 404 with the project's
  not-found page, custom `home/not-found.tw` included.
- **A marker import shortened the file.** Removing `@tw/server-only` /
  `@tw/client-safe` also removed the newline, so every stack frame below a
  marker was off by one. The line is blanked now; CRLF stays intact.
- **Node temp bundles leaked.** `twImportTs` wrote `tmpdir()/tw-<safe>.mjs` and
  never removed it -- one file per import. Deleted once the import resolves; the
  source map moved inline so a late throw still maps.
- **Temp filenames in stacks.** `.<name>.tw-override-<pid>-<seq>-<rand>` and
  `tw-<safe>.mjs` now resolve to the original file, line and column, at every
  site that prints a stack.

### Behavior changes

- **`serve` sends `charset=utf-8` on text types.** `text/css` becomes
  `text/css; charset=utf-8`; JSON likewise. Binary types (png, svg+xml, woff2,
  pdf) are unchanged. This is a production header change -- a client that
  matches content types strictly should be checked.
- **`tw dev` answers 404** where it used to render or answer 500 (see above).
- **Marker imports leave a blank line** instead of disappearing. Generated
  output is unchanged; only stack line numbers move, and they move to the
  correct value.
- **Node no longer leaves temp bundles** in `tmpdir()`.
- **Stacks show the original path** rather than a temp name.
- **`tw check` now runs the client-safe scan**, so `tw check --ignore TW311`
  now works.

### Added

- **Structural CSS checks in `tw check`.** `TW306` (a declaration in a `.css`
  file has no colon), `TW307` (an empty value), `TW308` (an unrecognized
  at-rule, a warning). No dependency.
- **Value-level CSS warnings.** `TW310` reports a value that does not match the
  property's grammar. `css-tree` is optional -- the framework declares no
  dependency on it and `dependencies` stays `{}`. When your project has it
  installed, `tw check` finds it and uses it, resolved from your project root;
  when it does not, the pass is skipped with one line saying so.
- **Client-safe security analysis.** `tw build` and `tw check` scan the modules
  that reach the browser:

  | code | severity | what |
  |---|---|---|
  | TW311 | warning | a private key or AWS key pair in a client-reachable module |
  | TW312 | warning | a live-looking key (`sk_live_`, `ghp_`, `xoxb-`, JWT) |
  | TW313 | warning | a secret-named export holding a literal |
  | TW314 | warning | a server-only env var read in client-reachable code |
  | TW315 | warning | a server-only package in the client graph |
  | TW316 | info | `@tw/client-safe` on a file carrying a secret-shaped value |
  | TW317 | warning | a secret env value found verbatim in the client bundle |

  This is an extra layer, not a guarantee. It cannot see a secret assembled at
  run time. Every code is advisory: `tw build` has no `--ignore` yet, so
  `TW311` -- the only code covering unambiguous shapes -- stays a warning until
  build can be told to skip a code.

### Known issues

- **`style scoped { }` block form is dropped.** The block parses without error,
  produces no CSS, and the rule silently disappears. The `<style scoped>` tag
  form works.
- **The scoped-selector rewrite mishandles `:is()`, `:not()`, `:has()`,
  `&:hover`, `&::before` and `*`.** Reachable in user projects through the tag
  form.
- **TSS shorthand gaps.** `fd`, `list`, `c-inherit` and `radius` are used in the
  examples but are in neither `TSS_SHORTHANDS` nor the docs, so those examples
  emit literal invalid CSS.
- **No `--ignore` in `tw build`.**
- **`fd: var(--x)` is not flagged** -- a `var()` value is skipped wholesale,
  which also skips the property check.
- **The scanner cannot see concatenated or dynamic secrets**, `import.meta.env`
  is unsupported, and `TW317` is dormant because nothing inlines env into a
  client bundle yet.
- **The `TW308` at-rule list is incomplete** (Tailwind v4's `@theme`,
  `@utility`, `@variant` are missing). That is why it is a warning.
- **One test compiles 146 fixtures in a single case**, now with an explicit 30s
  timeout; the real fix is to split it.

## [2.0.5]

A patch release on top of 2.0.4. Two features that were blocked by bugs, and a
run of stylesheet fixes.

### Added

- **Page-level imports reach `server { }` blocks.** A page may now import from
  `lib/` and use the binding inside a server block:

  ```tw
  import { getApps } from "lib/data"
  server { const apps = await getApps() }
  ```

  The import is resolved only when a block actually references it, and
  block-local imports keep precedence. Use the same name in markup and it is
  still `TW1007`, because that would have to reach the browser.
- **`@tw/client-safe`.** A module inside `lib/` opts out of the server-only
  default with `import "@tw/client-safe"`. `@tw/server-only` marks a module
  anywhere. A client-safe module that pulls in a server-only dependency still
  fails, with the whole import chain in the message.
- **`TW125`** reports an import whose local name is also a server-block
  built-in (`query`, `params`, `fetch`, …). Those bindings were silently
  replaced by the built-in, so the block ran against the wrong value.
- **`notFound()` in a static block.** The build skips that page and the host
  serves a real 404, instead of a 200 with a "not found" body that crawlers
  index.

### Fixed

- **TSS multi-line blocks.** A nested `@media`, `@container`, `@keyframes` or
  `@layer` produced invalid CSS — a selector-less rule, or one copy of the
  at-rule per inner rule so `@keyframes` lost frames. Custom properties
  (`--main`) and vendor prefixes (`-webkit-transform`) written on their own
  line were pasted into the previous declaration's value.
- **TSS strings.** A `;` or `}` inside a quoted string split the declaration and
  broke the block.
- **TSS statement at-rules.** `@import`, `@charset` and `@layer a, b;` came out
  as `* { @import: url(...) }` — the stylesheet imported nothing.
- **TSS shorthands.** Nine documented shorthands (`br-tl`, `br-tr`, `br-bl`,
  `br-br`, `fl`, `cl`, `dir`, `ww`, `va`) were never implemented, so
  `br-tl 4px` emitted the literal property `br-tl` and the corner stayed square.
- **TSS output shape.** A multi-line value printed across several lines; a
  property with no value swallowed the next declaration; empty blocks emitted
  empty rules.
- **Documentation.** `TW108` and `docs/client-modules.md` still described the
  old rules for `notFound()` and for importing `lib/` into a page.

### Notes

- `TW124` was already documented for a private-folder check, so the new
  collision diagnostic is `TW125`.
- Applying this needs `bun install`: `packages/client-safe` is a new workspace
  package.

## [2.0.4]

A patch release on top of 2.0.3. Bug fixes plus one deliberate behaviour change
(raw HTML in a `.tw` file is now an error, see below).

### Fixed

- **`tw dev` runs `server { }` blocks.** It called the compiler without
  `experimental.serverBlocks`, so `collectServerBlocks()` always came back empty
  and the block never executed: a page whose content came from `server { }`
  rendered with empty lists. The values are also merged the way the serve path
  does (`params` as a key, through `encodeServerValues`), which is what actually
  gets them into the markup.
- **`tw dev` sets `Content-Type` for `public/` files.** `new Response(Bun.file())`
  does not carry the file's type, so every `.svg`, `.css` and `.json` arrived
  without one and images showed as broken icons.
- **`state { }` in `layout.tw`.** Only the page's state was seeded into the vars
  the layout's markup is generated from, so a layout holding state for its own
  chrome rendered empty. Layouts are seeded first, so the page still wins a name
  clash.
- **`TW003` on valid inline tags.** `HTML_ELEMENTS` was missing `b`, `i`, `em`,
  `strong`, `small`, `u`, `s`, `ins`, `del`, `sub`, `sup`, `nobr`, `big`, `tt`
  and the SVG children (`circle`, `path`, `rect`, `g`, `defs`, `use`, …), which
  produced a warning per tag on markup that renders fine and buried the real
  findings.
- **`tw serve` answered 200 for an unknown dynamic param.** A route with a
  `params.twm` enumerates its slugs, and the static build only writes those — but
  the server matched `[slug]` for anything and rendered the fallback branch with
  200, so search engines indexed those as real pages. An unenumerated param is a
  404 now, through the normal not-found path.
- **`headers` config ignored an unknown key.** `{ path, headers }` — the natural
  guess, docs say `{ source, headers }` — was accepted silently and did nothing,
  so a CSP or X-Frame-Options set there never reached the response. The server
  names the unknown key at startup.
- **`tw adapter` notice counts SSR pages too.** It reported only `.twm` API
  routes; pages with `render ssr`, `stream`, `csr` or `ppr` cannot be served by a
  static adapter either and are counted now.

### Changed

- **Raw HTML in a `.tw` file is a build error (`TW123`).** It was never a
  supported form, but it parsed and then had its text rewritten by the class
  shorthand — `one two.` became `<two>`, `mid. sentence` became
  `<mid class="sentence">` — with no diagnostic. Write the element in TW syntax
  (`p { ... }`) instead. `<if>`, `<for>`, `<while>`, `<switch>` and components are
  unaffected.

### Docs

- `docs/syntax-interpolation.md` documents printing a literal brace (`\{` and
  `\}`), which already worked but was not written down.

## [2.0.3]

A patch release: bug fixes only, no breaking changes, no public API changes.

### Fixed

- **Runtime -- hydration no longer discards server-rendered values.** A value
  that comes from a page's `server { }` block is never serialised into
  `__tw_state`, so the client runtime saw it as missing: a `for` loop over such a
  value was emptied, an interpolation reading one was blanked, and an `if`
  testing one was hidden -- after the server had already rendered them correctly.
  An expression that evaluates to `undefined` is now treated as "not client
  state" and the server's markup is left alone. Real client state stays reactive.
- **`tw dev` -- `strategies.hydration.mode: "none"` is honoured.** The dev server
  injected the hydration runtime unconditionally, so there was no way to look at
  a page without hydration while building it.
- **CLI -- the `tw-framework` bin alias.** The package declared only a `tw` bin,
  so `bunx tw-framework dev` and a `"build": "tw-framework build"` script both
  failed with "not found" even though the README documents that form. Both names
  resolve to the same entry point now.

## [2.0.2]

A patch release: bug fixes only. No new features, no breaking changes, and no
public API changes -- 2.0.2 is a drop-in replacement for 2.0.1.

### Fixed

- **Runtime -- store getters over array state.** The documented cart pattern
  (`getters: { count: (state) => state.items.length }` with
  `add(item) { this.items.push(item) }`) returned a stale count: mutating an
  array in place keeps the same identity, so nothing downstream was notified.
  The state proxy now reports in-place mutation (`push`, `pop`, `splice`, `sort`,
  and so on) back to its reactive value, so a getter over it recomputes.
- **Runtime -- `VirtualList.getFirstVisibleIndex()`.** It was clamped to the item
  count rather than the last index, so a `scrollTop` past the content returned
  `100` for a 100-item list instead of `99`.
- **Compiler -- the live-list template.** A loop rendered on an interactive page
  carries its template in an attribute, which is decoded once when the page is
  parsed and parsed again by the runtime. Only the quotes were escaped, so an
  expression inside the template (`data-tw-if="it == &quot;b&quot;"`) lost its
  value at the first quote and evaluated to `it == `. The template now survives
  that first decode intact.
- **Compiler -- `TW098`.** The warning fired on a call to an imported helper,
  which the build does resolve and render correctly. Names from the page's own
  imports are now treated as evaluable, so only a genuinely unknown callee is
  flagged.
- **Runtime -- a conditional inside a live list.** The page-wide conditional
  pass re-evaluated `data-tw-if` / `data-tw-not` inside a live list with the loop
  variable out of scope, overwriting the per-item result and hiding the right
  branch for every item. Elements owned by a list are skipped now; the list
  itself still evaluates them with the variable bound.
- **Plugins -- `@tw/plugin-sitemap`.** An unconfigured `siteUrl` answered
  `/sitemap.xml` with `500`, which reads as a server fault. It answers `503`
  ("not configured") now; the message is unchanged.

- **Build — the server-only boundary.** Importing a server module into a page the
  documented way (`import { query } from "../../lib/db"`) was never rejected: the
  walker only recognised the `lib/`-prefixed and `.server.ts` forms, so a
  relative path into `lib/` was treated as an ordinary local module. Such an
  import now fails the build with `TW1007`, and a `.server` module is recognised
  with or without its extension. `lib/` is also copied into the output directory
  only after that check passes, so a rejected build no longer leaves the server
  source there.
- **Diagnostics — the SSRF lint (`TW117`).** It only matched a request-derived
  name written directly inside `fetch(...)`, so the ordinary shape
  (`const url = query.u; await fetch(url)`) passed silently. Assignments are now
  followed, so a request-derived value stays request-derived through them.

## [2.0.1]

A patch release: bug fixes only. No new features, no breaking changes, and no
public API changes -- 2.0.1 is a drop-in replacement for 2.0.0.

### Fixed

- **Compiler -- expressions.** Grouped and nested expressions, string
  concatenation, method calls, unary operators, `&&` (now yields its operand),
  and `.length` on a string all evaluate the way the docs describe. A call to a
  helper the page imports now works; an unknown callee no longer renders its own
  argument; a `}` inside an expression no longer ends it early.
- **Compiler -- conditions and loops.** A parenthesised `if` condition takes the
  right branch, and a loop over a computed collection (`.filter`, `.map`,
  `.slice`, `.concat`, `.reverse`) renders its items instead of an empty list.
- **Compiler -- components and props.** A dynamic prop (`prop={expr}`) binds its
  value; a prop written in the block form reaches the component; two or more
  classes with an `on:` binding no longer merge into one class name; a nested
  component no longer trips the circular check; `{page.description}` resolves and
  the description meta is emitted once.
- **Compiler -- diagnostics.** An interpolation the build cannot evaluate raises
  a warning (`TW098`) instead of silently rendering its source text.
- **Server.** Request-time render modes (`ssr`, `stream`) no longer 404 without a
  `cache` block; an unmatched path is answered with the nearest `not-found.tw`
  and the right status code; `error.tw` is rendered when a render fails; a named
  slot is filled after the layout chain is applied; a static resource answers
  only the methods that apply to it; `tw dev` runs a page's server blocks and
  shows the dev error page when one fails.
- **Runtime.** Store getters and actions follow the documented forms, `subscribe`
  receives the new value, catch-all routes match multiple segments, derived
  values propagate in a consistent order, and two helpers no longer throw on
  edge-case input.
- **Plugins.** A hook returns the first interception result rather than the last,
  so one plugin no longer disables another's `onRequest`; a command registered by
  a plugin is dispatched.
- **Tooling and docs.** `tw --help` reports the real version; the image, link and
  head helpers produce the documented output; several documentation corrections.
- **Security hardening** across token lifetime, upload validation, content-type
  checks, the crypto helpers and the link helpers. The details are intentionally
  not enumerated here -- upgrade if you are on 2.0.0.

## [2.0.0]

### Added

- **Server blocks** — a top-level `server { ... }` block on a `.tw` page runs
  server-side before the page renders, so a page can read request data, call
  `fetch`, read the session and guard a route without a client round trip. Names
  declared in the block are usable in the markup. On by default; opt out with
  `server: { blocks: false }`. See
  [docs/server-data.md](docs/server-data.md).
- **The server-only boundary** — `*.server.ts` modules and the `server-only`
  package keep secrets off the client. Importing a server-only module into a
  client module is a build error (`TW1007`).
- **Per-fetch cache and page cache** — `fetch` inside a block is instrumented
  (timeout, per-request dedupe, opt-in cache with a size cap), and a page's
  `cache { }` block adds `revalidate`, `expire`, `tag` and `vary`. A cached
  page's server block cannot read request-scoped data (`TW111`).
- **Session wiring on the page path** — `server.use(...)` middleware now runs
  for page and `.twm` route requests, and `asMiddleware()` adapts express-style
  middleware (`sessionMiddleware`, `csrfProtection`, …) so `getSession()` and
  `requireUser()` work without manual per-request wiring. A middleware's
  `Set-Cookie` is delivered on the page response. See
  [docs/server-data.md](docs/server-data.md).
- **Diagnostics** — `TW099`–`TW117` cover server blocks: block syntax, static
  and cached-page scope rules, serialization, the payload cap, and the SQL/SSRF
  lints. See [docs/error-reference.md](docs/error-reference.md).
- **`server:defer { }`** — a deferred server block: the shell goes out with a
  `<tw-defer>` placeholder for each deferred value, and the values stream in
  afterwards with a patcher that fills them. See
  [docs/whats-new.md](docs/whats-new.md).

### Changed

- **Server blocks are on by default.** The `experimental.serverBlocks` flag is
  gone from the config surface: set `server: { blocks: false }` to turn the
  feature off. The old `experimental.serverBlocks` key is still read as a
  deprecated alias, so existing configs keep working.
- The error-code ranges are now an explicit allocation map at the top of
  `packages/compiler/tw/diagnostics/codes.ts`; server blocks own `TW099`–`TW119`,
  and the reserved routing band moved to `TW120+`.

## Earlier releases

Releases before `2.0.0` (the `1.0.x` line) predate this changelog; see the git
tags and the release notes on GitHub.
