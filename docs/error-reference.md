# TW Framework — Error Reference

Every error the TW compiler, runtime, and CLI can produce, with explanations and fixes.

> **Reserved codes.** A few codes in the registry are declared for future use and
> are not emitted by any rule yet; they are marked `"reserved": true` in
> `errors.json`. Everything else in this document is a diagnostic you can
> actually hit. `tests/release-audit.test.ts` keeps the two lists honest — a
> reserved code cannot be emitted, and every code the source emits must be
> declared.

---

## How Errors Work

When something goes wrong, TW Framework gives you:
1. **Error code** (e.g., `TW001`)
2. **File and line number** (e.g., `home/page.tw:12:3`)
3. **What went wrong** (human-readable message)
4. **How to fix it** (suggested solution)

### Error severity levels

| Level | Meaning |
|-------|---------|
| `error` | Stops compilation. Must fix. |
| `warning` | Compiles but may cause issues. Should fix. |
| `info` | Informational. No action needed. |

---

## Syntax Errors (TW001–TW020)

### TW001 — Unexpected Token

```
Error TW001: Unexpected token "}" at home/page.tw:15:1

  Expected: attribute name, text, or child element
  Found: "}"

  Fix: Check for missing opening brace "{" or extra closing brace "}".
      Every tag.class { ... } must have matching braces.
```

**Cause:** You have an extra `}` or missing `{`.

**Fix:**
```tw
// WRONG:
div.container {
  h1 "Hello"
}    // ← extra brace

// CORRECT:
div.container {
  h1 "Hello"
}
```

---

### TW002 — Missing Closing Tag

```
Error TW002: Missing closing tag for <div> at home/page.tw:8:3

  The <div> element was opened but never closed.

  Fix: Add the closing brace "}" for the div element.
```

**Cause:** You forgot to close an element with `}`.

**Fix:**
```tw
// WRONG:
div.container {
  h1 "Hello"
  p "World"
// ← missing }

// CORRECT:
div.container {
  h1 "Hello"
  p "World"
}
```

---

### TW003 — Invalid Attribute Value

```
Error TW003: Invalid attribute value at home/page.tw:10:15

  Attribute "href" expects a string value in quotes.
  Found: href /about (without quotes)

  Fix: Wrap the value in quotes: href "/about"
```

**Cause:** Attribute value not in quotes.

**Fix:**
```tw
// WRONG:
a href /about { "About" }

// CORRECT:
a.nav-link "About" {
  href "/about"
}
```

---

### TW004 — Unknown CSS Property

```
Error TW004: Unknown CSS property
```

**Cause:** A CSS property in a `.tss` block that the browser does not know, so the declaration is dropped.

**Fix:** Check the property name; TSS shorthands such as `fd`, `p` and `bg` compile to real CSS properties.

---
### TW005 — Invalid Directive

```
Error TW005: Unknown directive "@unknown" at home/page.tw:3:1

  "@unknown" is not a recognized TW directive.

  Valid directives: page, state, head, body, section, layout, load, render,
  revalidate, redirect, rewrite, import, export, define, config, middleware, meta

  Fix: Check the directive name spelling or remove it.
```

---

### TW006 — Unknown Attribute

```
Error TW006: Unknown attribute
```

**Cause:** An attribute on an element that is not a known HTML attribute, ARIA attribute, `data-*` or event.

**Fix:** Check the attribute name.

---
### TW007 — Mismatched Closing Tag

```
Error TW007: Mismatched closing tag at home/page.tw:15:1

  Expected </div> but got </section>

  Fix: Make sure closing tag matches the opening tag.
```

---

### TW000 — Generic Error

```
Error TW000: Generic error with no specific code
```

**Cause:** An error raised without a code of its own — a `TWError` built from a thrown exception while a page was compiling.

**Fix:** Read the message: the detail is in the text, not the code.

---

### TW008 — Layout Directive Without a Name

```
Error TW008: Layout directive must specify a layout name
```

**Cause:** A `layout` directive with no layout name after it.

**Fix:** Name the layout: `layout "main"`.

---

### TW009 — Import Without a Source Module

```
Error TW009: Import must specify a source module
```

**Cause:** An `import` line that never says where the names come from.

**Fix:** Add the source: `import { Card } from "./components/Card.tw"`.

---

### TW010 — State Variable Without a Name or Value

```
Error TW010: State variable must have a name and value
```

**Cause:** A `state` declaration that is missing its name or its starting value.

**Fix:** `state count = 0` — both parts are required.

---

### TW011 — Invalid Render Mode

```
Error TW011: Render mode must be one of: static, server, edge, interactive
```

**Cause:** The value after `render` is not one of the render modes the parser accepts.

**Fix:** Use one of the render modes the error lists, for example `render ssr`.

---

### TW012 — Revalidate Must Be a Positive Number

```
Error TW012: Revalidate must be a positive number (seconds)
```

**Cause:** `cache { revalidate ... }` with a value that is zero, negative or not a number.

**Fix:** Give the revalidate window in seconds as a positive number.

---

### TW013 — Redirect Without a Target URL

```
Error TW013: Redirect must specify a target URL
```

**Cause:** A `redirect` directive that names no destination.

**Fix:** Add the target: `redirect "/new-path"`.

---

### TW014 — Component Not Found

```
Error TW014: Component not found
```

**Cause:** A component tag whose name is neither a registered component nor a built-in one.

**Fix:** Import the component, or check the spelling of the tag.

---

### TW015 — Duplicate Attribute on an Element

```
Error TW015: Duplicate attribute on element
```

**Cause:** The same attribute appears twice on one element.

**Fix:** Keep one of the two attributes.

---

### TW018 — Empty Style Block

```
Error TW018: Style block is empty
```

**Cause:** A `style { }` block with nothing inside it.

**Fix:** Add rules to the block or remove it.

---

### TW020 — Duplicate Page Directive

```
Error TW020: Duplicate page directive
```

**Cause:** A second `page { }` directive in the same file.

**Fix:** Keep one `page { }` block per file.

---

## Structure & Attribute Errors (TW020–TW049)

### TW021 — Undefined Variable Referenced

```
Error TW021: Undefined variable referenced
```

**Cause:** An interpolation or expression uses a name that is not in scope — no state variable, loop variable, parameter or import of that name.

**Fix:** Declare it with `state`, or import it.

---

### TW022 — Undefined Component Referenced

```
Error TW022: Undefined component referenced
```

**Cause:** A component tag whose name is not registered and is not a built-in component.

**Fix:** Import or register the component first.

---

### TW023 — Slot Used Outside of a Component

```
Error TW023: Slot used outside of a component
```

**Cause:** A `slot` is rendered in a page rather than inside a component.

**Fix:** Move the slot into the component that owns it.

---

### TW024 — Type Is Not Assignable to Type

```
Error TW024: Type is not assignable to type
```

**Cause:** A value's inferred type does not fit the type expected where it is used.

**Fix:** Fix the value or the expected type.

---

### TW025 — Unused Import

```
Error TW025: Unused import
```

**Cause:** An import whose names are never used in the page.

**Fix:** Remove the import.

---

### TW026 — Unused State Variable

```
Error TW026: Unused state variable
```

**Cause:** A state variable that is declared but never read.

**Fix:** Remove it, or use it.

---

### TW027 — Variable Declared but Never Used

```
Error TW027: Variable declared but never used
```

**Cause:** The semantic checker reports a `let`, `const` or `var` declaration that is never used.

**Fix:** Remove the declaration, or use it.

---

### TW028 — Variable Shadows an Outer Declaration

```
Error TW028: Variable shadows an outer declaration
```

**Cause:** A local declaration reuses the name of a binding in an outer scope.

**Fix:** Rename one of the two.

---

### TW029 — Variable Used Before Its Declaration

```
Error TW029: Variable used before its declaration
```

**Cause:** A `let`/`const` variable is read before the line that declares it (the temporal dead zone).

**Fix:** Move the declaration above its first use.

---

### TW030 — Variable Already Declared

```
Error TW030: Variable already declared
```

**Cause:** A `var` redeclares a name that already exists as `let` or `const` in the same scope.

**Fix:** Rename one of the two declarations.

---

### TW031 — Type Is Not Assignable to Declared Type

```
Error TW031: Type is not assignable to declared type
```

**Cause:** A binding's inferred type does not fit the type written in its annotation.

**Fix:** Change the value, or correct the annotation.

---

### TW032 — Empty Binding Expression

```
Error TW032: Binding expression is empty
```

**Cause:** A binding such as `:value=""` with no expression after the colon.

**Fix:** Give the binding an expression, or drop the attribute.

---

### TW033 — Component Requires Slot Content

```
Error TW033: Component requires slot content
```

**Cause:** A component that declares it needs children was rendered with none.

**Fix:** Pass the content it needs between the tags.

---

### TW034 — Unknown Event Name

```
Error TW034: Unknown event name
```

**Cause:** An event binding whose event name is not a known DOM event.

**Fix:** Use a real event name such as `click` or `input`.

---

### TW035 — Unknown Directive

```
Error TW035: Unknown directive
```

**Cause:** A directive name the compiler does not recognise.

**Fix:** Check the directive name against the directive list.

---

### TW036 — Duplicate Component Definition

```
Error TW036: Duplicate component definition
```

**Cause:** Two components with the same name in one file.

**Fix:** Rename one of them.

---

### TW037 — State Variable Has No Initial Value

```
Error TW037: State variable has no initial value
```

**Cause:** A `state` declaration with no value and no type.

**Fix:** Give it a starting value: `state count = 0`.

---

### TW038 — Unreachable Code After a Terminator

```
Error TW038: Unreachable code after a terminator
```

**Cause:** Statements after a `return`, `break` or `continue` in the same block.

**Fix:** Delete the unreachable statements.

---

### TW039 — Infinite Loop Detected

```
Error TW039: Infinite loop detected
```

**Cause:** A `while true` loop that has no `break` anywhere in its body.

**Fix:** Add a `break` or a real loop condition.

---

### TW040 — Image Missing alt

```
Error TW040: Image missing alt attribute
```

**Cause:** An `<img>` element with no `alt` attribute.

**Fix:** Add `alt="description"` — use `alt=""` for a decorative image.

---

### TW041 — Form Input Missing Label

```
Error TW041: Form input missing label
```

**Cause:** An `<input>` with no `id`, no `aria-label` and no `<label>` next to it.

**Fix:** Add a `<label>` element or an `aria-label` attribute.

---

### TW042 — Button Missing Accessible Text

```
Error TW042: Button missing accessible text
```

**Cause:** A `<button>` with no text content and no `aria-label`.

**Fix:** Add text content or an `aria-label`.

---

### TW043 — Unreachable Code After a Return Statement

```
Error TW043: Unreachable code after a return statement
```

**Cause:** Statements after a `return` inside a component or function body.

**Fix:** Remove the unreachable code.

---

### TW044 — Invalid ARIA Role

```
Error TW044: Invalid ARIA role
```

**Cause:** A `role="..."` value that is not one of the known ARIA roles.

**Fix:** Use a valid ARIA role name.

---

### TW045 — Invalid ARIA Attribute

```
Error TW045: Invalid ARIA attribute
```

**Cause:** An `aria-*` attribute that is not a known ARIA attribute.

**Fix:** Check the attribute name against the ARIA attribute list.

---

### TW046 — Heading Hierarchy Skip

```
Error TW046: Heading hierarchy skip detected
```

**Cause:** A heading jumps more than one level, for example `h1` straight to `h3`.

**Fix:** Use the next level down, or keep the order.

---

## Semantic Errors (TW050–TW069)

### TW050 — Large Inline Script

```
Error TW050: Large inline script -- consider extracting
```

**Cause:** A `<script>` block over 5000 characters.

**Fix:** Extract it to an external .js file so it caches.

---

### TW051 — Large Inline Style

```
Error TW051: Large inline style -- consider extracting
```

**Cause:** A `<style>` block over 5000 characters.

**Fix:** Extract it to an external .css file so it caches.

---

### TW052 — Deeply Nested DOM Tree

```
Error TW052: Deeply nested DOM tree
```

**Cause:** The page nests elements more than 20 levels deep.

**Fix:** Flatten the structure, or split it into components.

---

### TW053 — Too Many DOM Nodes

```
Error TW053: Too many DOM nodes
```

**Cause:** The page has more than 500 elements.

**Fix:** Break the page into smaller components.

---

### TW054 — Unoptimized Image

```
Error TW054: Unoptimized image -- consider lazy loading
```

**Cause:** An `<img>` without `loading="lazy"` — unless it is marked eager or is a small icon (32px or less).

**Fix:** Add `loading="lazy"` for images below the fold.

---

### TW061 — Dangerous HTML Injection

```
Error TW061: Dangerous HTML injection detected
```

**Cause:** An interpolated text or a script block mentions `innerHTML` or `document.write`.

**Fix:** Build the DOM with elements instead, or sanitise the HTML first.

---

### TW063 — External Script Without Integrity

```
Error TW063: External script without integrity check
```

**Cause:** A `<script src="...">` with no `integrity` attribute.

**Fix:** Add an SRI `integrity` hash for the script.

---

### TW068 — eval() Usage

```
Error TW068: eval() usage detected
```

**Cause:** A script block calls `eval(`.

**Fix:** Remove the eval — parse or call the code directly.

---

## Quality Errors (TW070–TW089)

### TW071 — Avoid Inline Styles

```
Error TW071: Avoid inline styles -- use CSS classes
```

**Cause:** An element carries inline styles instead of a class.

**Fix:** Move the rules into a CSS class.

---

### TW072 — Use a Button for a Click

```
Error TW072: Consider using a button instead of a div with click
```

**Cause:** A `<div>` has a click handler.

**Fix:** Use `<button>` — it is focusable and announced as a button.

---

### TW075 — Image Without width/height

```
Error TW075: Add width/height to images
```

**Cause:** An `<img>` with no `width` or `height` attribute.

**Fix:** Set both so the layout does not shift while the image loads.

---

### TW076 — External Link Without rel=noopener

```
Error TW076: Use rel="noopener" for external links
```

**Cause:** A link with `target="_blank"` and no `rel="noopener"`.

**Fix:** Add `rel="noopener"` (or `rel="noopener noreferrer"`).

---

### TW088 — Deprecated Import Path

```
Error TW088: Deprecated import path
```

**Cause:** An import from a module path that has a documented replacement.

**Fix:** Import from the replacement the message names.

---

## Routing Errors (TW120–TW140)

### TW120 — Route Not Found

```
Error TW120: Route not found: /nonexistent

  No page.tw file matches the URL "/nonexistent".

  Fix:
    1. Create home/nonexistent/page.tw
    2. Or create a not-found.tw in the nearest layout directory
    3. Or create a global home/not-found.tw for all 404s
```

**Cause:** The URL has no matching route.

---

### TW121 — Duplicate Route

```
Error TW121: Duplicate route at /about

  Two files resolve to the same URL "/about":
    - home/about/page.tw
    - home/(marketing)/about/page.tw

  Fix: Rename one of the directories or use different route groups.
```

**Cause:** Two directories resolve to the same URL path (route groups are transparent).

---

### TW122 — Missing page.tw

```
Error TW122: Directory "home/about/" has no page.tw

  The directory exists but contains no page.tw file.
  Directories without page.tw are not routes.

  Fix:
    1. Create home/about/page.tw
    2. Or remove the directory if it is not a route
```

**Cause:** You created a directory but forgot to add `page.tw`.

---

### TW123 — Invalid Route File Name

```
Error TW123: Invalid route file "about.tw"

  Files like "about.tw" are not recognized as routes.
  Every route must be a directory containing "page.tw".

  Fix: Move about.tw to about/page.tw
       mkdir -p home/about && mv home/about.tw home/about/page.tw
```

**Cause:** You used `about.tw` instead of `about/page.tw`.

---

### TW125 — Import Name Collides With a Server-Block Built-in

```
Error TW125: import 'query' from "lib/db" is also a server-block built-in
```

**Cause:** every `server { }` block is given `params`, `query`, `headers`,
`cookies`, `env`, `fetch`, `getSession`, `requireUser`, `redirect` and
`notFound` for free. An import whose local name matches one of them would be
silently replaced by the built-in, so the block would run against the wrong
value.

**Fix:** rename the local binding -- `import { query as dbQuery } from "lib/db"`.
The built-in `query` keeps working.

---

### TW124 — Private Folder Contains page.tw

```
Error TW124: Private folder "_components" contains page.tw

  Private folders (starting with "_") are excluded from routing.
  page.tw inside a private folder has no effect.

  Fix: Remove _components/page.tw or rename the folder.
```

---

## Render Mode Errors (TW200–TW210)

### TW200 — Interactive State in Static Render

```
Error TW200: Interactive state is not allowed in static rendering mode.

  → File: home/about/page.tw:5:1
  → Render mode: static
  → Problem: state { } block with reactive variables is present,
    but "render static" is set in page config.

  Static pages are pre-rendered at build time. They cannot have
  client-side interactivity (state, event handlers).

  Fix:
    1. Change render mode: render ssr (allows interactivity)
    2. Or remove the state { } block if the page is truly static
    3. Or use render island for partial hydration
```

**Cause:** You have `render static` + `state` + `on:click` in the same file.

**Fix:**
```tw
// WRONG:
page { render static }
state { count = 0 }
button on:click "count++" { "Click" }

// FIX option 1: Change to ssr
page { render ssr }
state { count = 0 }
button on:click "count++" { "Click" }

// FIX option 2: Remove interactivity
page { render static }
// no state, no on:click
p "This is a static page"
```

---

### TW201 — Invalid Render Mode

```
Error TW201: Invalid render mode "hybrid"

  Valid render modes: static, ssr, island, edge

  Fix: Use one of the valid modes.
       page { render ssr }
```

---

## Extension Errors (TW300–TW321)

### TW300 — Wrong Extension for File Type

```
Error TW300: File "loading.twm" should use .tw extension

  UI special files (loading, error, not-found, global-error, default, head,
  page, layout, template) must use the .tw extension.

  .twm is for server-side files only (route, middleware).

  Fix: Rename loading.twm to loading.tw
```

**Cause:** You used `.twm` for a UI file.

**Fix:** Rename `loading.twm` → `loading.tw`

---

### TW301 — TSS Shorthand in CSS File

```
Error TW301: TSS shorthand "bg" is not valid in a .css file.

  → File: components/Card.module.css:12:3
  → Written: bg: #f00;
  → Problem: "bg" is a TSS shorthand, not a standard CSS property.

  TSS shorthands only work in .tss and .module.tss files.
  Plain .css and .module.css files require standard CSS property names.

  Fix:
    1. Use full CSS property:  background: #f00;
    2. Or rename file to .tss:  Card.module.tss (shorthands allowed)
```

**Cause:** You wrote `bg`, `p`, `m`, etc. in a `.css` file.

**Fix:**
```css
/* WRONG (.css file): */
.card { bg: #fff; p: 20px; }

/* CORRECT (.css file): */
.card { background: #fff; padding: 20px; }
```

Or rename the file to `.tss` and keep shorthands.

---

### TW302 — API Function in .tw File

```
Error TW302: Function declaration "fn get()" is not allowed in .tw files

  → File: home/api/route.tw:1:1
  → Problem: "fn get(request) { }" is server-side syntax.
    API functions belong in .twm files, not .tw files.

  Fix: Rename the file from route.tw to route.twm
```

**Cause:** You wrote `fn get()` in a `.tw` file.

**Fix:** Rename to `.twm`.

---

### TW303 — Unbalanced Braces in a Stylesheet

```
Error TW303: Unbalanced braces in a stylesheet -- a rule block is never closed

  → File: style/home.tss:20:1
  → Problem: a `{` opened a rule block that is never closed with `}`.

  Fix: add the missing `}`.
```

---

### TW306 — A Declaration in a .css File Has No Colon

```
Error TW306: A declaration in a .css file has no colon

  → File: style/site.css:12:5
  → Problem: a plain .css file uses standard CSS, where every declaration is
    `property: value`. This line has no colon, so the browser drops it.

  Fix: add the colon -- `color: red`, not `color red`. If the file is meant to
  use TSS shorthand, rename it to .tss.
```

---

### TW307 — A Declaration Has an Empty Value

```
Error TW307: A declaration has an empty value

  → File: style/home.tss:8:3
  → Problem: the property is written but nothing follows the colon, so the
    declaration sets nothing.

  Fix: give the property a value, or delete the declaration.
```

---

### TW308 — Unrecognized At-Rule in a Stylesheet

```
Warning TW308: Unrecognized at-rule in a stylesheet

  → File: style/home.tss:20:1
  → Problem: `@` followed by a name this build does not recognize. Usually a
    typo (`@medias`), sometimes an at-rule newer than this release.

  Fix: check the spelling. If the at-rule is valid and simply unknown to this
  version, ignore the warning -- it is advisory and never fails a build.
```

---

### TW305 — Markup in .twm File

```
Error TW305: Markup is not allowed in .twm files

  → File: home/api/route.twm:10:1
  → Problem: Tag "div" found. .twm files contain server-side
    JavaScript functions only, not markup.

  Fix: Move markup to a .tw file.
```

---

### TW304 — Middleware in Wrong Location

```
Error TW304: middleware.twm must be at project root, not inside home/

  → File: home/middleware.twm
  → Problem: Middleware must be placed at the project root level,
    not inside the home/ routing directory.

  Fix: Move home/middleware.twm to ./middleware.twm (project root)
```

---

### TW310 — Declaration Value Does Not Match the Property

```
Error TW310: A declaration value does not match the property's grammar
```

**Cause:** A CSS declaration whose value does not fit the property's grammar (a length where a colour belongs, for example).

**Fix:** Use a value the property accepts.

---

### TW311 — Private Key or AWS Key Pair in the Client Bundle

```
Error TW311: A private key or AWS key pair is in a module that reaches the browser
```

**Cause:** The scan found a private key block or an AWS key id with its secret in a module that reaches the browser.

**Fix:** Move the secret to the server and read it from the environment there.

---

### TW312 — Live-Looking API Key in the Client Bundle

```
Error TW312: A live-looking API key is in a module that reaches the browser
```

**Cause:** The scan found a key-shaped literal (a pattern match, not a confirmed secret) in client-reachable code.

**Fix:** Move the key to the server; if it is a false positive, mark the file `@tw/client-safe`.

---

### TW313 — Secret-Named Export Holds a Literal

```
Error TW313: A secret-named export holds a literal value in client-reachable code
```

**Cause:** A `export const` whose name says secret/token/key is assigned a string literal in client-reachable code.

**Fix:** Read it from the environment on the server instead.

---

### TW314 — Server-Only Env Var Read in Client Code

```
Error TW314: A server-only environment variable is read in client-reachable code
```

**Cause:** Client-reachable code reads a `process.env` variable marked server-only.

**Fix:** Pass the value from the server, or rename the variable if it is really public.

---

### TW315 — Server-Only Package Imported in Client Code

```
Error TW315: A server-only package is imported by client-reachable code
```

**Cause:** A package marked server-only is imported by a module that reaches the browser.

**Fix:** Move the import into a server block or a server-only file.

---

### TW316 — @tw/client-safe Marker on a File With a Secret-Shaped Value

```
Error TW316: The @tw/client-safe marker is on a file that carries a secret-shaped value
```

**Cause:** A file carrying the `@tw/client-safe` marker still contains a value that looks like a secret.

**Fix:** Remove the secret, or remove the marker if the file is not client-safe.

---

### TW317 — Secret Env Value Appears in the Client Bundle

```
Error TW317: A secret environment value appears verbatim in the client bundle
```

**Cause:** A value from a secret environment variable is present verbatim in the built client bundle.

**Fix:** Find where it is inlined and read it on the server instead.

---

### TW318 — TSS Token Is Neither Shorthand Nor CSS Property

```
Error TW318: A TSS token is neither a shorthand nor a CSS property, so it compiles to an ignored declaration
```

**Cause:** A token in a `.tss` block is not a TSS shorthand and not a CSS property, so it compiles to a declaration the browser drops.

**Fix:** Use a real CSS property name or a TSS shorthand.

---

### TW319 — Ignored Line in a .tss Block

```
Error TW319: A line in a .tss block did not form a declaration and was ignored
```

**Cause:** A line in a `.tss` block did not form a declaration and was skipped.

**Fix:** Write it as `property value`, one declaration per line.

---

### TW320 — Unclosed ( in a .tss Block

```
Error TW320: A "(" in a .tss block is never closed, so the value runs to the end of the block
```

**Cause:** A `(` in a `.tss` block is never closed, so the value runs to the end of the block.

**Fix:** Close the parenthesis.

---

### TW321 — Client JS Could Not Be Minified

```
Error TW321: A client JS file could not be minified by esbuild, so the unminified source is emitted
```

**Cause:** esbuild could not minify a client JS file, so the unminified source is emitted.

**Fix:** Check the esbuild binary is installed and the file parses.

---

## Import Errors (TW400–TW410)

### TW400 — Module Not Found

```
Error TW400: Cannot find module "@./components/Header.tw"

  → File: home/page.tw:1:1
  → Problem: The imported file does not exist.

  Fix:
    1. Check the path: does home/../components/Header.tw exist?
    2. Check spelling: Header.tw vs header.tw (case-sensitive)
    3. Create the file if it does not exist
```

---

### TW401 — Circular Import

```
Error TW401: Circular import detected

  → home/page.tw imports components/Layout.tw
  → components/Layout.tw imports home/page.tw

  Fix: Break the cycle. Layouts should not import pages.
       Use slot { } for child content instead of importing.
```

---

### TW402 — Invalid Import Path

```
Error TW402: Invalid import path "components/Header"

  → File: home/page.tw:1:1
  → Problem: Import path must start with "@./" or "@/"
    and include the file extension.

  Fix: import Header from "@./components/Header.tw"
       or:   import Header from "@/components/Header.tw"
```

### TW1007 — Server-Only Module in Client Module

Server-only code (`lib/` modules, relative `.js`/`.ts` files, `@tw/*` framework
modules) was imported from a page or layout — a client module. Server
dependencies must never enter the client graph: they can hold database clients,
credentials and other private logic.

```
✗ Build failed — server-only module in client module
    TW1007: home/admin/page.tw → ../lib/db
      Server-only modules (lib/, .twm, @tw/*) cannot be imported from page.tw / layout.tw.
```

Fix: move the server logic into `lib/*.ts` or a `.twm` API route, and let the
page call it through an API route instead of importing it directly.

```
  → Problem: page.tw is a client module; ../lib/db runs on the server only.

  Fix:
    1. Create a route:   home/api/orders/route.twm
    2. Import server code there:  import { db } from "lib/db"
    3. Call it from the page with a fetch("/api/orders") in a handler
```

`tw dev` reports the same violation in the dev console instead of failing
the page. See the client modules guide for the full server/client boundary.

---

## Build Errors (TW500–TW520)

### TW500 — Build Failed

```
Error TW500: Build failed — 3 errors found

  3 files had compilation errors. Fix the errors above and try again.

  Run "tw check" to see all errors.
```

---

### TW501 — Output Directory Not Writable

```
Error TW501: Cannot write to output directory ".tw/"

  → Permission denied or directory does not exist.

  Fix:
    1. Create the directory: mkdir -p .tw
    2. Check permissions: chmod -R 755 .tw/
    3. Or change outputDir in tw.config.ts
```

---

### TW502 — Port Already in Use

```
Error TW502: Port 3000 is already in use

  Another process is using port 3000.

  Fix:
    1. Use a different port: tw dev --port 3001
    2. Or kill the process using port 3000:
       lsof -i :3000  (find PID)
       kill <PID>
```

---

## Runtime Errors (TW600–TW620)

### TW600 — Server Error

```
Error TW600: Internal Server Error

  An unexpected error occurred while rendering /blog/hello-world.

  Check:
    1. home/blog/[slug]/page.tw for syntax errors
    2. State variables referenced in markup are declared
    3. No undefined function calls
```

---

### TW601 — State Variable Not Defined

```
Error TW601: State variable "userName" is not defined

  → File: home/page.tw:12:5
  → Problem: "{userName}" is used in interpolation but not declared in state { }.

  Fix: Add "userName" to the state block:
       state { userName = "default" }
```

---

### TW602 — Undefined Event Handler

```
Error TW602: Event handler "submitForm" is not defined

  → File: home/page.tw:15:20
  → Problem: on:click "submitForm()" references "submitForm"
    which is not a recognized state operation or function.

  Fix:
    1. If it is a state operation, use: on:click "count++"
    2. If it is a function, define it in a <script> block
    3. Or import it from a .ts file
```

---

## CLI Errors (TW700–TW710)

### TW700 — Command Not Found

```
Error TW700: Unknown command "tw buildz"

  Did you mean "tw build"?

  Available commands:
    tw create <name>     Create a new project
    tw dev               Start dev server
    tw build             Build for production
    tw serve             Serve production build
    tw check             Type check
    tw ship              Build + deploy
```

---

### TW701 — Project Not Found

```
Error TW701: No TW project found in current directory

  Could not find tw.config.ts or home/ directory.

  Fix:
    1. Navigate to your project: cd my-app
    2. Or create a new project: tw create my-app
```

---

### TW702 — Bun Not Installed

```
Error TW702: Bun runtime is not installed

  TW Framework needs Bun 1.0+ or Node 18+.

  Install:
    curl -fsSL https://bun.sh/install | bash

  Or use Node.js as fallback:
    npm install
    npx tw dev
```

---

## Cache Errors (TW090–TW093)

### TW090 — Cache Directive Without a Window

```
Error TW090: cache { } requires a `revalidate N` window or a `life "profile"` (docs/cache-tags.md)
```

A `cache { }` block (page frontmatter or `fn cached` handler) has neither
`revalidate` nor `life`. **Fix:** add a window — `cache { revalidate 60 }` —
or a profile — `cache { life "hours" }` (docs/cache-tags.md).

### TW091 — Impure Cached Handler

```
Error TW091: fn cached get in home/api/x/route.twm is impure (request.cookies) -- handler excluded from caching
```

A `fn cached` body touches `request.cookies`, `request.headers`,
`request.body`, or calls `setSignal(...)`. Cached responses are shared
across visitors — per-request input cannot be part of one. **Fix:** remove
`fn cached` from this handler, or drop the impure access. `request.params`
and `request.query` are allowed (they are part of the cache key).

### TW092 — Unknown Cache Profile

```
Error TW092: Unknown cache profile "product". Add it to tw.config.ts cache.profiles or use one of: seconds, minutes, hours, days, max.
```

**Fix:** define the profile in `tw.config.ts` under `cache.profiles`, or
use a built-in name.

### TW093 — Non-Deterministic Cached Handler (warning)

```
Warning TW093: fn cached get calls a non-deterministic function -- the value freezes into the cache entry
```

The handler calls `Date.now()`, `Math.random()`, or `crypto.randomUUID()`.
The first value becomes part of the cached entry until it refreshes.
Legitimate for "generated at" stamps; remove the call if you need
per-request freshness.

---

## State & Loop Errors (TW094–TW098)

### TW094 — Invalid State Literal

```
Error TW094: Invalid state literal -- array/object elements must be comma-separated (and objects need colons)
```

A `state` declaration holds a malformed literal — array elements without
commas, or object entries without `:`. **Fix:** separate array elements with
commas and give every object key a colon: `items = ["a", "b"]`,
`user = { name: "Ada", age: 36 }`.

### TW095 — Invalid For-Loop Iterable

```
Error TW095: Invalid for-loop iterable -- use {varName} or a valid comma-separated literal
```

`for x in <expr>` got something that is neither a state variable
(`{items}`) nor a comma-separated literal. **Fix:** iterate a state variable
— `for item in {items}` — or a literal list — `for n in 1, 2, 3`.

### TW096 — Unknown State Variable in Interpolation (warning)

```
Warning TW096: Unknown state variable in interpolation (renders empty)
```

`{name}` refers to a state variable that was never declared. The build
succeeds and the slot renders empty, so this is a warning rather than an
error. **Fix:** declare it in the page's `state { }` block, or correct the
spelling.

### TW097 — `while` With a Comparison Renders Once (warning)

```
Warning TW097: while with a comparison renders its body ONCE at build time unless the body assigns to state -- use for loops for repetition
```

Server-side rendering evaluates state once; a `while` condition that reads
state cannot change during that pass unless the body assigns to it, so the
body is emitted a single time. An assignment in the body (`n = n + 1`,
`n += 1`) runs at build time, the condition is re-checked, and the loop really
iterates -- no warning then. **Fix:** use a `for` loop for repetition, or move
the logic into a client-side handler where state can actually mutate.

---

### TW098 — Interpolation Cannot Be Evaluated

```
Error TW098: Interpolation cannot be evaluated at build time -- it renders as its source text
```

**Cause:** An interpolation calls something the compiler cannot evaluate at build time, so the `{...}` text is rendered as written.

**Fix:** Compute the value in a state variable, a helper the compiler knows, or a server block.

---

## Server Blocks (TW099–TW119)

> The feature model is in [Server Data](./server-data.md).

### TW099 — Unknown Server Modifier

```
Error TW099: Unknown server modifier (only ':defer' is supported)
```
**Cause:** `server:foo { }` — only `server { }` and `server:defer { }` exist. **Fix:** drop the modifier.

---

### TW100 — Expected `{` After `server`

```
Error TW100: Expected '{' after 'server'
```
**Cause:** a top-level `server` not followed by `{` (or `:ident {`). **Fix:** open the block, or use the `server` keyword as intended.

---

### TW101 — Unclosed Server Block

```
Error TW101: Unclosed server block -- a '}' never closes the 'server {'
```
**Cause:** the block's `{` is never closed. **Fix:** add the closing `}`.

---

### TW102 — Server Block Name Collision

```
Error TW102: Server block declares a name that collides with state { } or a route param
```
**Cause:** a declared name is also in `state { }` or equals a route param. **Fix:** rename it.

---

### TW103 — Static Block Read Headers/Cookies/Query

```
Error TW103: A static page's server block cannot read headers, cookies or query
```
**Cause:** a `render static` block read a per-request value. **Fix:** make the page `render ssr`, or remove the read.

---

### TW104 — Static Block Read Params Without Enumeration

```
Error TW104: A static page's server block cannot read params without enumerated params
```
**Cause:** a static dynamic route reads `params` with no `params.twm` / `fn generate()`. **Fix:** add `params.twm`.

---

### TW105 — Server Block in a Layout

```
Error TW105: Server blocks in layouts are not supported yet
```
**Cause:** a `server { }` block in a layout file. **Fix:** move it into the page.

---

### TW106 — Request Context Unavailable in a Static Block

```
Error TW106: Request context (headers/cookies/query/params) is not available in a static server block
```
**Cause:** the runtime trap fired — a static block reached a per-request value (directly, via an alias, or via destructuring). **Fix:** see TW103/TW104.

---

### TW107 — `getSession()`/`requireUser()` in a Static Block

```
Error TW107: getSession()/requireUser() are not available in a static page's server block
```
**Fix:** make the page `render ssr`.

---

### TW108 — `redirect()` in a Static Block

```
Error TW108: redirect() is not available in a static page's server block
```
**Cause:** a static page is built before the request, so there is no response to redirect.
**Fix:** make the page `render ssr`.

`notFound()` is allowed in a static block: the build skips that page, so the host serves a real 404 instead of a 200 with a "not found" body.

---

### TW109 — Unsafe `redirect()` Target

```
Error TW109: redirect() target must be a same-origin internal path
```
**Cause:** an absolute URL, protocol-relative `//`, or a control character. **Fix:** use an internal path such as `/login`.

---

### TW110 — Credential Header on a Cached Fetch

```
Error TW110: A cached fetch must not set an Authorization, Proxy-Authorization or Cookie header
```
**Cause:** a `fetch(..., { cache })` set a credential header (literal → build; computed → runtime). **Fix:** drop the cache, or the header.

---

### TW111 — Cached Page Read a Per-Request Value

```
Error TW111: A cached page's server block cannot read headers, cookies, getSession() or requireUser()
```
**Cause:** the cached-page context trap fired. **Fix:** read only `params`, the `vary` query and `env`.

---

### TW112 — `vary` on a Static Page

```
Error TW112: cache { vary } is only valid on an ssr page (not static)
```
**Fix:** make the page `render ssr`, or drop `vary`.

---

### TW113 — Non-Serializable Server-Block Value

```
Error TW113: A server-block value is not serializable (function/Map/Set/Date-class/cycle/...)
```
**Cause:** a referenced value is a function, symbol, bigint, `NaN`/`Infinity`, `Map`, `Set`, `WeakMap`, `Promise`, a class instance, a buffer/typed array, a cycle, or deeper than 20. **Fix:** map it to a plain object (a `Prisma.Decimal` → a number/string).

---

### TW114 — Payload Over the Cap

```
Error TW114: The server-block payload exceeds server.maxPayloadBytes
```
**Fix:** send less data, or raise `server.maxPayloadBytes`.

---

### TW115 — `env` Read Into Markup

```
Error TW115: A server-block value reads env (possible secret leak into markup)
```
**Cause:** a referenced value reads `env`. **Fix:** do not interpolate secrets; only the variable name appears in the message.

---

### TW116 — SQL Lint (warning)

```
Warning TW116: SQL-looking template literal interpolates request data (lint)
```
A heuristic. **Fix:** use parameterized queries.

---

### TW117 — SSRF Lint (warning)

```
Warning TW117: fetch() with a request-derived URL (SSRF lint)
```
A heuristic. **Fix:** build the URL from an allow-list, not from request data.

---

### TW118 — Control Flow in a Deferred Block

```
Error TW118: A deferred server block cannot redirect() or notFound() -- the
  response has already begun

  → File: home/page.tw:8:3
  → Problem: a `server:defer { }` block runs after the shell is flushed, so a
    redirect or a 404 would arrive too late to change the response.

  Fix: move the guard into the page's `server { }` block.
```

**Cause:** `redirect()` or `notFound()` inside `server:defer { }`.

---

### TW119 — Deferred Block on a Cached Page

```
Error TW119: A deferred server block cannot be used on a cached page -- cache { }
  serves one HTML to every request

  → File: home/page.tw:6:1
  → Problem: a `cache { }` page is a single HTML shared by every request, but a
    `server:defer { }` block produces a per-request value.

  Fix: drop the cache { } block, or move the work into the page's server { } block.
```

**Cause:** `server:defer { }` on a page with `cache { }`.

---

## Error Recovery

The TW compiler has built-in error recovery:

1. **Single-token insertion:** If a token is missing, the compiler synthesizes it and continues
2. **Single-token deletion:** If an unexpected token appears, the compiler skips it
3. **Panic mode:** On severe errors, the compiler skips to the next safe point (next tag or directive)
4. **Partial output:** The compiler produces output even with errors (best-effort rendering)

This means a single error does not stop the entire build. You get all errors at once, fix them, and rebuild.

---

## Debug Tips

| Symptom | What to check |
|---------|---------------|
| Blank page | Browser console for JS errors, check if page.tw has valid markup |
| 404 error | Check if route directory has page.tw, check spelling |
| Styles missing | Check if .tss file is imported, check if selectors match |
| State not updating | Check if on:click handler is correct, check state variable name |
| Layout not wrapping | Check if layout.tw exists in parent directory, check for slot { } |
| Component not rendering | Check import path, check component name (case-sensitive) |
| API returns 500 | Check route.twm syntax, check for undefined variables |
| Slow build | Check for large imports, enable code splitting in config |

---

## Reading an Error

Every error carries a code, a file position and a fix. The general workflow:

1. Read the code's range below — the prefix tells you the system
2. Open the file at the reported line
3. Apply the fix from the error's message

## Error Code Ranges

| Range | System |
|-------|--------|
| TW000 | Generic / fallback |
| TW001–TW019 | Syntax — parsing `.tw` files |
| TW020–TW049 | Structure & attributes |
| TW050–TW069 | Semantics |
| TW070–TW089 | Quality — performance, accessibility, security, best-practice, deprecation |
| TW090–TW097 | Cache, state & loops |
| TW099–TW119 | Server blocks — see [Server Data](./server-data.md) |
| TW120–TW199 | Routing *(reserved)* |
| TW200–TW299 | Render modes *(reserved)* |
| TW300–TW399 | Extensions (`.tw` / `.twm` / `.tss`) — real: TW303, TW306, TW307, TW308, TW310–TW321 |
| TW400–TW499 | Imports *(reserved)* |
| TW500–TW599 | Build *(reserved)* |
| TW600–TW699 | Runtime *(reserved)* |
| TW700–TW799 | CLI *(reserved)* |
| TW1007 | The server boundary — server-only import in a page/layout |

`errors.json` (generated from `ERROR_CODES`) is the single source of truth.
The reserved bands are a convention, not emitted codes — they carry no entry
in the registry until a rule starts emitting them. The allocation map also
lives at the top of `packages/compiler/tw/diagnostics/codes.ts`.

## TW1007 — The Most Important Build Error

```
✗ Build failed — server-only module in client module
    TW1007: home/admin/page.tw → ../lib/db
```

A page or layout imported something from the server graph: `lib/...`, a relative `.js`/`.ts` file, or `@tw/*`. Server code belongs in `lib/` modules and `.twm` routes. This failure is a protection — it stops database clients and secrets from being bundled into a public page. The complete model: [Client Modules](./client-modules.md).

## Related

- [Client Modules](./client-modules.md) — TW1007 in context
- [Render Modes](./render-modes.md) — TW200 rules
- [Syntax Overview](./syntax-guide.md)
