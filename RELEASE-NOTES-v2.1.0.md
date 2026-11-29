# TW Framework 2.1.0

A minor release. Two CSS validation passes, a client-safe security scan, eleven
new diagnostic codes, and four behaviours where `tw dev` disagreed with
`tw serve`.

```bash
npm install tw-framework@2.1.0
```

---

## `tw dev` now behaves like `tw serve`

Three disagreements only showed up after deploying.

**Page-level imports reach server blocks.** A page importing from `lib/` and
using the binding inside `server { }` answered 500 in dev while the build
succeeded. Dev resolved only block-local imports, so the name was unbound at run
time.

**Unenumerated params answer 404.** A dynamic route whose `params.twm` does not
enumerate the requested value rendered in dev but 404'd in serve. A URL that is
dead in production no longer works in development.

**`notFound()` answers 404.** It was treated as a server error and answered 500.
It now returns the project's not-found page, custom `home/not-found.tw`
included.

---

## CSS validation in `tw check`

**Structural checks, no dependency.** `TW306` (a declaration in a `.css` file
has no colon), `TW307` (an empty value), `TW308` (an unrecognized at-rule, a
warning).

**Value-level warnings.** `TW310` reports a value that does not match the
property's grammar. `css-tree` is **optional** — the framework declares no
dependency on it and `dependencies` stays `{}`. If your project has it
installed, `tw check` finds it and uses it, resolved from your project root. If
not, the pass is skipped and says so.

```bash
npm install -D css-tree   # optional, enables TW310
tw check
```

---

## Client-safe security analysis

`tw build` and `tw check` scan the modules that reach the browser.

| code | severity | what |
|---|---|---|
| TW311 | warning | a private key or AWS key pair in a client-reachable module |
| TW312 | warning | a live-looking key (`sk_live_`, `ghp_`, `xoxb-`, JWT) |
| TW313 | warning | a secret-named export holding a literal |
| TW314 | warning | a server-only env var read in client-reachable code |
| TW315 | warning | a server-only package in the client graph |
| TW316 | info | `@tw/client-safe` on a file carrying a secret-shaped value |
| TW317 | warning | a secret env value found verbatim in the client bundle |

**This is an extra layer, not a guarantee.** It cannot see a secret assembled at
run time. Every code is advisory: `tw build` has no `--ignore` yet, so `TW311`
stays a warning until build can be told to skip a code.

```bash
tw check --ignore TW311
```

---

## Stacks point at your file

Error stacks used to show the loader's temp name — `.page.tw-override-91-0-…ts`
on Bun, `tw-<safe>.mjs` on Node. They now resolve to the file you wrote, with
the right line and column.

Two related fixes came with it:

- **A marker import shortened the file.** Removing `@tw/server-only` /
  `@tw/client-safe` also removed the newline, so every stack frame below a
  marker was off by one.
- **Node temp bundles leaked.** One file per import, forever. Deleted once the
  import resolves.

---

## The production header change

`tw serve` now sends `charset=utf-8` on text types:

```
text/css   ->  text/css; charset=utf-8
application/json -> application/json; charset=utf-8
```

Binary types are unchanged. **If a client matches content types strictly, check
it.**

---

## Known issues

- `style scoped { }` block form is dropped; the `<style scoped>` tag form works.
- The scoped-selector rewrite mishandles `:is()`, `:not()`, `:has()`,
  `&:hover`, `&::before` and `*`.
- `fd`, `list`, `c-inherit` and `radius` are used in the examples but are in
  neither `TSS_SHORTHANDS` nor the docs.
- No `--ignore` in `tw build`.
- `fd: var(--x)` is not flagged — a `var()` value is skipped wholesale.
- The scanner cannot see concatenated or dynamic secrets, and `import.meta.env`
  is unsupported.
- The `TW308` at-rule list is incomplete, which is why it is a warning.
