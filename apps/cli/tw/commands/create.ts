/** tw create -- scaffold a new TW project with the modern syntax and structure. */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export function slugify(text: string): string {
  return text.toLowerCase().trim().replace(/\s+/g, "-");
}

export async function createCommand(): Promise<void> {
  const args = process.argv.slice(3);
  const name = args[0];

  if (!name) {
    console.error("Usage: tw create <name>");
    console.error("       tw create <name> --template minimal");
    process.exit(1);
  }

  // Parse template
  let template = "default";
  for (let i = 1; i < args.length; i++) {
    if (args[i] === "--template" && args[i + 1]) {
      template = args[i + 1];
    }
  }

  // Next-pattern flags
  const skipInstall = args.includes("--skip-install");
  const disableGit = args.includes("--disable-git");

  // SECURITY: the project name becomes a directory under the current working
  // directory -- it must be a single safe path segment, never a traversal
  // (`../x`, `a/../../b`, absolute paths, ...).
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.includes("..")) {
    console.error(`Invalid project name: "${name}"`);
    console.error("Use letters, digits, dashes, underscores or dots (single path segment).");
    process.exit(1);
  }

  const targetDir = join(process.cwd(), name);

  console.log(`\n  Creating TW project: ${name}\n`);

  // Create directory structure -- home/ based routing
  const dirs = [
    "",
    "home",
    "home/about",
    "home/blog",
    "home/api",
    "home/api/users",
    "components",
    "lib",
    "public",
    "public/css",
    "public/js",
    "public/img",
    "style",
    "plugins",
  ];

  for (const dir of dirs) {
    await mkdir(join(targetDir, dir), { recursive: true });
  }

  // Generate files based on template
  switch (template) {
    case "minimal":
      await createMinimalProject(targetDir, name);
      break;
    case "blog":
      await createBlogProject(targetDir, name);
      break;
    case "dashboard":
      await createDashboardProject(targetDir, name);
      break;
    default:
      await createDefaultProject(targetDir, name);
  }

  // Always generate these
  await createPackageJson(targetDir, name);
  await createTwConfig(targetDir, name);
  await createGitignore(targetDir);
  await createReadme(targetDir, name);
  await createVercelJson(targetDir);

  console.log(`\n  \u2713 Project created: ${name}`);

  // Git init (Next pattern) -- best effort, silent skip
  if (!disableGit) {
    try {
      const { spawnSync } = await import("node:child_process");
      const git = spawnSync("git", ["init"], { cwd: targetDir, stdio: "ignore" });
      if (git.status === 0) console.log("  \u2713 Initialized a git repository");
    } catch {
      /* git not available -- skip */
    }
  }

  // Auto-install (Next pattern) -- best effort, graceful on failure
  if (!skipInstall) {
    console.log("\n  Installing packages. This might take a couple of minutes.\n");
    try {
      // Use the project's own package manager (a fresh scaffold has no
      // lockfile, so detection falls back to npm unless the template wrote a
      // packageManager field).
      const { resolvePackageManager, runInstall, commandLine, installAllArgs } = await import("@tw/shared");
      const manager = resolvePackageManager(targetDir).manager;
      const ok = runInstall(targetDir, manager, [], { stdio: "inherit" });
      if (!ok) {
        console.log("\n  Install skipped -- run `" + commandLine(installAllArgs(manager)) + "` inside the project.");
      }
    } catch {
      console.log("  Install skipped -- run `npm install` inside the project.");
    }
  }

  console.log(`\n  Success! Created ${name} at ${targetDir}`);
  console.log("\n  Inside that directory, you can run several commands:\n");
  console.log("    npm run dev");
  console.log("      Starts the development server.\n");
  console.log("    npm run build");
  console.log("      Builds the app for production.\n");
  console.log("    npm start");
  console.log("      Runs the built app in production mode.\n");
  console.log("  We suggest that you begin by typing:\n");
  console.log(`    cd ${name}`);
  console.log("    npm run dev\n");
}

async function createPackageJson(dir: string, name: string): Promise<void> {
  const pkg = {
    name,
    version: "0.1.0",
    private: true,
    type: "module",
    scripts: {
      dev: "tw dev",
      build: "tw build",
      start: "tw serve",
      check: "tw check",
      ship: "tw ship",
    },
    dependencies: {
      "tw-framework": "^2.4.1",
    },
    devDependencies: {
      typescript: "^5.4.0",
      "@types/bun": "^1.1.0",
    },
  };

  await writeFile(join(dir, "package.json"), JSON.stringify(pkg, null, 2));
  console.log("  \u2713 package.json");
}

async function createTwConfig(dir: string, name: string): Promise<void> {
  const config = `import type { TwConfigInput } from "tw-framework";

export default {
  name: "${name}",
  version: "0.1.0",

  dev: {
    port: 3000,
    host: "localhost",
    hmr: true,
    openBrowser: false,
  },

  build: {
    target: "browser",
    minify: true,
    sourcemap: true,
    splitting: true,
  },

  server: {
    port: 3000,
    host: "0.0.0.0",
    compression: "brotli",
  },

  css: {
    engine: "tss",
    autoprefixer: true,
  },

  // Every subsystem offers all of its options; pick one per project.
  // Omitting this block keeps today's defaults, so nothing changes until
  // you opt in. Run 'tw doctor' to see the resolved values and warnings.
  strategies: {
    signals:   { transport: "sse" },   // sse | ws | long-poll
    css:       { engine: "tss" },      // tss | tailwind | css | scss
    render:    { engine: "tw-vdom" },  // tw-vdom | react | preact | none
    runtime:   { server: "auto" },     // auto | bun | node | deno | edge
    api:       { runtime: "node" },    // node | edge
    state:     { model: "signals" },   // signals | hooks | store
    auth:      { model: "session" },   // session | jwt | oauth
    data:      { layer: "routes" },    // routes | graphql | trpc
    cache:     { mode: "isr" },        // isr | swr | none | cdn
    db:        { adapter: "sql" },     // sql | kv | vector
    hydration: { mode: "auto" },       // auto | full | islands | none
    packages:  { manager: "auto" },    // auto | npm | pnpm | yarn | bun
  },

  redirects: [],
  rewrites: [],
  headers: [],
  middleware: [],
  plugins: [],
} satisfies TwConfigInput;
`;

  await writeFile(join(dir, "tw.config.ts"), config);
  console.log("  \u2713 tw.config.ts");
}

async function createGitignore(dir: string): Promise<void> {
  const content = `node_modules/
.tw/
dist/
*.log
.env
.env.local
.DS_Store
.vercel
.netlify
`;

  await writeFile(join(dir, ".gitignore"), content);
  console.log("  \u2713 .gitignore");
}

async function createReadme(dir: string, name: string): Promise<void> {
  const content = `# ${name}

Built with TW Framework 2.4.1.

## Getting Started

\`\`\`bash
npm install
npm run dev
\`\`\`

## Build

\`\`\`bash
npx tw build
npx tw serve
\`\`\`

## Project Structure

\`\`\`
${name}/
\u251c\u2500\u2500 home/              # File-based routing (root)
\u2502   \u251c\u2500\u2500 layout.tw        # Root layout (wraps all pages)
\u2502   \u251c\u2500\u2500 page.tw          # Home page \u2192 /
\u2502   \u251c\u2500\u2500 loading.tw       # Loading UI
\u2502   \u251c\u2500\u2500 error.tw         # Error boundary
\u2502   \u251c\u2500\u2500 not-found.tw     # 404 page
\u2502   \u251c\u2500\u2500 about/
\u2502   \u2502   \u2514\u2500\u2500 page.tw      # \u2192 /about
\u2502   \u2514\u2500\u2500 blog/
\u2502       \u2514\u2500\u2500 [slug]/
\u2502           \u2514\u2500\u2500 page.tw      # \u2192 /blog/:slug
\u251c\u2500\u2500 components/         # Reusable components
\u251c\u2500\u2500 style/              # .tss stylesheets
\u251c\u2500\u2500 lib/                # Utils and helpers (.ts)
\u251c\u2500\u2500 public/             # Static assets
\u251c\u2500\u2500 middleware.twm      # Root middleware
\u251c\u2500\u2500 tw.config.ts        # Framework config
\u2514\u2500\u2500 package.json
\`\`\`

## Extensions

| Extension | Purpose |
|-----------|---------|
| .tw | UI components (pages, layouts, loading, error, etc.) |
| .twm | Server-side modules (API routes, middleware) |
| .tss | Styles (CSS + shorthands) |
| .ts | Pure logic / config |

## Routing Rules

- Every route is a directory containing \`page.tw\`
- \`layout.tw\` wraps children automatically
- \`[slug]/page.tw\` creates dynamic routes
- \`[...rest]/page.tw\` creates catch-all routes
- \`[[...optional]]/page.tw\` creates optional catch-alls
- \`(group)/\` creates route groups (hidden from URL)
- \`@slot/\` creates parallel route slots
- \`route.twm\` creates API endpoints
`;

  await writeFile(join(dir, "README.md"), content);
  console.log("  \u2713 README.md");
}

async function createVercelJson(dir: string): Promise<void> {
  // A scaffold app is SSR + API routes, so it needs Vercel's serverless path
  // (a function that runs the whole TW server) -- a static outputDirectory
  // would deploy an empty site. Same source as `tw adapter vercel` / `tw ship`.
  const shared: any = await import("../../../../packages/adapters/tw/vercel.ts").catch(() => null);
  const config = shared?.vercelServerlessConfig?.() ?? {
    buildCommand: "npx tw build",
    installCommand: "npm install",
    functions: {
      "api/tw-server.ts": { memory: 512 },
    },
    rewrites: [
      { source: "/(.*)", destination: "/api/tw-server" },
    ],
  };

  await writeFile(join(dir, "vercel.json"), JSON.stringify(config, null, 2) + "\n");
  console.log("  \u2713 vercel.json");

  const fnDir = join(dir, "api");
  await mkdir(fnDir, { recursive: true });
  const entry = shared?.vercelServerlessEntry?.() ?? [
    "// TW Framework -- Vercel serverless entry.",
    "// Runs the full TW server (SSR pages + .twm API routes) as a Vercel",
    "// function. vercel.json rewrites every route here.",
    'import { TWServer } from "tw-framework/server";',
    "",
    "const server = new TWServer({",
    "  rootDir: process.cwd(),",
    "});",
    "",
    "export default async function handler(request: Request): Promise<Response> {",
    "  return server.handleRequest(request);",
    "}",
    "",
  ].join("\n");
  await writeFile(join(fnDir, "tw-server.ts"), entry);
  console.log("  \u2713 api/tw-server.ts");
}

// --- Default Template --------------------------------------------------

async function createDefaultProject(dir: string, name: string): Promise<void> {
  // T() used to be an identity stub -- every `${name}`
  // placeholder in the templates below shipped LITERALLY into the
  // scaffolded project (bug report: `a.brand { href "/" "${name}" }`
  // rendered a bogus <href> element and `app: "${name}"` in the API
  // JSON). Substitute the real project name here.
  const T = (s: string) => s.split("${name}").join(name);

  // The template's write targets -- created up front (recursive, so the
  // [slug] / [id] bracket dirs are no problem).
  for (const d of [
    ["home"], ["home", "about"], ["home", "blog", "[slug]"],
    ["home", "api", "hello"], ["home", "api", "users", "[id]"], ["home", "api", "stats"],
    ["components"], ["lib"], ["style"], ["tests"], ["public"],
  ]) {
    await mkdir(join(dir, ...d), { recursive: true });
  }

  // home/layout.tw -- root layout: html shell, site nav, footer
  const layoutTw = T(`import "@./style/global.tss"
import "@./style/site.tss"
import Header from "@./components/Header.tw"
import Footer from "@./components/Footer.tw"

html {
  head {
    meta charset "utf-8"
    meta name "viewport" content "width=device-width, initial-scale=1"
  }
  body {
    // Components are plain .tw files, imported and used like tags.
    Header { title "${'$'}{name}" }
    main.site { slot { } }
    Footer { }
  }
}
`);
  await writeFile(join(dir, "home", "layout.tw"), layoutTw);
  console.log("  \u2713 home/layout.tw (site shell: nav + footer)");

  // home/page.tw -- the home page: hero, feature cards, interactive counter
  const pageTw = T(`import Card from "@./components/Card.tw"
import "@./style/home.tss"

page {
  title "Home"
  description "A complete starter: pages, components, APIs, cache"
  render ssr
}

state { count = 0 }

div.front {
  section.hero {
    p.eyebrow "TW Framework starter"
    h1 "Hello from ${'$'}{name}"
    p.lede "This scaffold is a working app, not a placeholder: a rendered home page, a component, dynamic blog routes, three API endpoints (one cached), middleware, and tests. Open the files -- each one teaches one thing."
    div.cta {
      a "Read the about page" { href "/about" }
      a "Try the API" { href "/api/hello" }
    }
  }

  section.features {
    h2 "What is already wired"
    div.cards {
      Card { title "Routing" body "home/about/page.tw serves at /about. blog/[slug]/page.tw is a dynamic route." }
      Card { title "APIs" body "route.twm files under home/api/ are JSON endpoints -- three ship here." }
      Card { title "Cache" body "home/api/stats/route.twm is fn cached with a tag -- watch the number freeze." }
    }
  }

  section.interactive {
    h2 "Client state, zero config"
    p "Islands hydrate only the interactive parts. This counter ships as state and an event expression:"
    button.btn on:click "count++" { "Clicked {count} times" }
    p.hint "No handler files, no wiring -- the expression IS the handler."
  }
}
`);
  await writeFile(join(dir, "home", "page.tw"), pageTw);
  console.log("  \u2713 home/page.tw (hero + cards + counter)");

  // home/about/page.tw
  const aboutTw = T(`import "@./style/about.tss"

page {
  title "About"
  description "What this starter contains and where to go next"
  render static
}

div.about {
  section.head {
    p.eyebrow "About"
    h1 "What you are holding"
    p.lede "A complete TW Framework starter: every folder has a purpose and every file has real content."
  }
  section.body {
    h2 "The folders"
    table.map {
      thead { tr { th "Path" th "What it is" } }
      tbody {
        tr { td "home/" td "Your routing root -- every page.tw is a route" }
        tr { td "home/api/" td "route.twm files are JSON endpoints" }
        tr { td "components/" td "Reusable .tw components, imported into pages" }
        tr { td "lib/" td "Server-side TypeScript modules (data, helpers)" }
        tr { td "style/" td "TSS stylesheets, global and per-page" }
        tr { td "public/" td "Static files served as-is" }
        tr { td "tests/" td "Bun tests -- run with bun test" }
      }
    }
    h2 "Where to go next"
    ol.next {
      li "Change the title in home/page.tw and rebuild -- tw build"
      li "Add home/shop/page.tw -- it serves at /shop with zero configuration"
      li "Add an API route: a new folder under home/api/ with a route.twm"
      li "Read AGENTS.md and docs/ in the framework repo for the full manual"
    }
  }
}
`);
  await writeFile(join(dir, "home", "about", "page.tw"), aboutTw);
  console.log("  \u2713 home/about/page.tw (folder map + next steps)");

  // home/loading.tw
  const loadingTw = T(`div.skeleton {
  div.bar.w60 { }
  div.bar.w40 { }
  div.bar.w80 { }
  p "Loading..."
}
`);
  await writeFile(join(dir, "home", "loading.tw"), loadingTw);
  console.log("  \u2713 home/loading.tw (skeleton)");

  // home/error.tw
  const errorTw = T(`div.errorbox {
  h1 "Something went wrong"
  p "The page failed to render. Check the serve log for the diagnostic -- TW errors always carry a code."
  a.btn "Try the home page" { href "/" }
}
`);
  await writeFile(join(dir, "home", "error.tw"), errorTw);
  console.log("  \u2713 home/error.tw (error boundary)");

  // home/not-found.tw
  const notFoundTw = T(`div.nf {
  h1 "404"
  p "That route does not exist. Folders are routes: to create /pricing, add home/pricing/page.tw."
  a.btn "Back home" { href "/" }
}
`);
  await writeFile(join(dir, "home", "not-found.tw"), notFoundTw);
  console.log("  \u2713 home/not-found.tw (404 page)");

  // home/blog/[slug]/page.tw -- dynamic route reading lib/posts.ts
  const blogPostTw = T(`import "@./style/post.tss"

page {
  title "Blog"
  description "A dynamic post route"
  render ssr
}

div.post {
  header.head {
    p.eyebrow "Dynamic route -- blog/[slug]"
    h1 "Getting started with TW"
    p.meta "2 min read -- by the ${'$'}{name} starter"
  }
  section.body {
    p "This page is served from a dynamic segment: any slug under / resolves here, and a real app would look the post up in a data module (see lib/posts.ts for the pattern)."
    h2 "Why dynamic routes"
    ul { li "One file serves every post -- no route registration" li "The slug arrives as a parameter" li "Unknown slugs can render their own empty state or 404" }
    h2 "Add your own post"
    p "Extend lib/posts.ts and branch on the slug -- the shape is already here."
  }
  nav.back { a "Back home" { href "/" } }
}
`);
  await writeFile(join(dir, "home", "blog", "[slug]", "page.tw"), blogPostTw);
  console.log("  \u2713 home/blog/[slug]/page.tw (dynamic post)");

  // ---- API routes ----
  const apiHelloTwm = T(`fn get(request) {
  return {
    status: 200,
    json: {
      ok: true,
      app: "${'$'}{name}",
      message: "Edit home/api/hello/route.twm to change this response.",
      now: "handlers run on the server -- secrets stay here",
    },
  }
}
`);
  await writeFile(join(dir, "home", "api", "hello", "route.twm"), apiHelloTwm);
  console.log("  \u2713 home/api/hello/route.twm (plain endpoint)");

  const apiUsersListTwm = T(`const USERS = [
  { id: "1", name: "tw-team", role: "maintainer" },
  { id: "2", name: "Aisha", role: "editor" },
  { id: "3", name: "Dev", role: "reader" },
]

fn get(request) {
  return { status: 200, json: { ok: true, count: USERS.length, users: USERS } }
}
`);
  await writeFile(join(dir, "home", "api", "users", "route.twm"), apiUsersListTwm);
  console.log("  \u2713 home/api/users/route.twm (list)");

  const apiUsersTwm = T(`const USERS = [
  { id: "1", name: "tw-team", role: "maintainer" },
  { id: "2", name: "Aisha", role: "editor" },
  { id: "3", name: "Dev", role: "reader" },
]

fn get(request) {
  const id = String(request.params?.id ?? "")
  if (id) {
    const user = USERS.find((u) => u.id === id)
    if (!user) return { status: 404, json: { ok: false, error: "unknown user id" } }
    return { status: 200, json: { ok: true, user } }
  }
  return { status: 200, json: { ok: true, count: USERS.length, users: USERS } }
}
`);
  await writeFile(join(dir, "home", "api", "users", "[id]", "route.twm"), apiUsersTwm);
  console.log("  \u2713 home/api/users/[id]/route.twm (params)");

  const apiStatsTwm = T(`import { next } from "counter"

fn cached get(request) {
  cache { revalidate 10, expire 60, tag "stats" }
  return {
    status: 200,
    json: {
      ok: true,
      requestCount: next(),
      note: "fn cached: call twice -- the number freezes for 10 seconds, then the entry goes STALE (served + refreshed), then MISS at 60s.",
    },
  }
}
`);
  await writeFile(join(dir, "home", "api", "stats", "route.twm"), apiStatsTwm);
  console.log("  \u2713 home/api/stats/route.twm (fn cached + tag)");

  // ---- components ----
  const headerTw = T(`import "@./style/header.tss"

header.component {
  div.inner {
    p.title "{props.title}"
    nav.row {
      a "Home" { href "/" }
      a "About" { href "/about" }
    }
  }
}
`);
  await writeFile(join(dir, "components", "Header.tw"), headerTw);
  console.log("  \u2713 components/Header.tw");

  const footerTw = T(`footer.component {
  p "Made with TW Framework -- components are just .tw files"
  p.small "Import me with: import Footer from \\"@./components/Footer.tw\\""
}
`);
  await writeFile(join(dir, "components", "Footer.tw"), footerTw);
  console.log("  \u2713 components/Footer.tw");

  const cardTw = T(`div.card {
  h3 "{props.title}"
  p "{props.body}"
}
`);
  await writeFile(join(dir, "components", "Card.tw"), cardTw);
  console.log("  \u2713 components/Card.tw (props demo)");

  // ---- styles ----
  const globalTss = T(`* { margin 0; padding 0; box-sizing border-box }

body {
  font-family system-ui, -apple-system, "Segoe UI", sans-serif
  c #223
  bg #fdfdfc
  lh 1.55
}

a { c #2563eb; td none }
a:hover { td underline }
`);
  await writeFile(join(dir, "style", "global.tss"), globalTss);
  console.log("  \u2713 style/global.tss (tokens)");

  const siteTss = T(`// Site shell (layout.tw): nav + footer + main container.
.sitenav { bg #111; c #fff; p 14px 0 }
.sitenav .wrap { maxw 960px; m 0 auto; d flex; ai center; gap 24px; padding 0 20px }
.brand { td none; c #fff; fw 800; fs 18px }
.links { d flex; gap 16px; ml auto }
.links a { c #dde; fs 14px }
.site { maxw 960px; m 0 auto; padding 28px 20px; minh 60vh }
.sitefoot { border-top 1px solid #eef; mt 40px; p 22px 0; c #667; fs 13px }
.sitefoot .wrap { maxw 960px; m 0 auto; padding 0 20px }
.sitefoot .small { c #99a; fs 12px; mt 4px }
`);
  await writeFile(join(dir, "style", "site.tss"), siteTss);
  console.log("  \u2713 style/site.tss (shell)");

  const homeTss = T(`// Home page (home/page.tw).
.hero { mb 34px }
.eyebrow { fs 12px; tt uppercase; ls 2px; c #99a; mb 8px }
.hero h1 { fs 34px; mb 10px }
.lede { c #445; maxw 620px; fs 16px; mb 18px }
.cta { d flex; gap 12px; mb 8px }
.cta a { bg #111; c #fff; td none; p 10px 16px; br 10px; fw 700; fs 14px }
.cta a + a { bg #fff; c #111; border 1px solid #111 }
.features { mb 32px }
.features h2, .interactive h2 { fs 20px; mb 12px }
.cards { d grid; grid-template-columns repeat(3, 1fr); gap 14px }
.card { bg #f8f9fb; br 14px; p 18px }
.card h3 { fs 16px; mb 6px }
.card p { c #667; fs 13px }
.interactive p { c #445; maxw 560px; fs 15px; mb 10px }
.btn { p 10px 16px; br 10px; bg #16a34a; c #fff; fw 700; fs 14px }
.hint { c #889; fs 13px; mt 8px }
`);
  await writeFile(join(dir, "style", "home.tss"), homeTss);
  console.log("  \u2713 style/home.tss");

  const aboutTss = T(`// About page (home/about/page.tw).
.head { mb 26px }
.head h1 { fs 30px; mb 8px }
.head .lede { c #445; maxw 600px }
.body h2 { fs 18px; mt 24px; mb 10px }
.map { border-collapse collapse; w 100%; mt 8px }
.map th { text-align left; fs 12px; c #889; pb 6px }
.map td { pb 6px; pr 18px; border-bottom 1px solid #eef; fs 14px }
.next li { pb 6px; fs 15px; maxw 620px }
`);
  await writeFile(join(dir, "style", "about.tss"), aboutTss);
  console.log("  \u2713 style/about.tss");

  const postTss = T(`// Blog post page (home/blog/[slug]/page.tw).
.head { mb 22px }
.head h1 { fs 28px; mb 6px }
.meta { c #889; fs 13px }
.body h2 { fs 18px; mt 20px; mb 8px }
.body p { c #445; maxw 640px; fs 15px }
.body ul { pl 18px }
.body li { pb 6px; fs 15px; c #445 }
.back { mt 24px }
`);
  await writeFile(join(dir, "style", "post.tss"), postTss);
  console.log("  \u2713 style/post.tss");

  const headerTss = T(`// Header component (components/Header.tw).
.component { border-bottom 1px solid #eef; p 14px 0 }
.inner { maxw 960px; m 0 auto; d flex; ai baseline; gap 18px; padding 0 20px }
.title { fw 800; fs 16px }
.row { d flex; gap 14px }
.row a { fs 14px }
`);
  await writeFile(join(dir, "style", "header.tss"), headerTss);
  console.log("  \u2713 style/header.tss");

  const cardTss = T(`// Card component (components/Card.tw).
.card h3 { fs 15px; mb 5px }
.card p { fs 13px; c #667 }
`);
  await writeFile(join(dir, "style", "card.tss"), cardTss);
  console.log("  \u2713 style/card.tss");

  // ---- middleware ----
  const middlewareTwm = T(`// Middleware rules run before routing (docs/middleware.md).
// This sample rate-limits the API: 60 requests per minute per path. Rules
// run in order and are fail-closed: a request that matches but fails a
// condition gets the rule's response, and no page code ever runs.
//
// Note: a rule with ONLY match + response (no condition blocks) applies
// to EVERY matching request -- e.g. a site-wide maintenance page. tw serve
// lists each rule at startup and flags those unconditional ones.

rule "api rate limit" {
    match "/api/**"
    rate_limit {
        requests 60
        window 60
        identity "path"
    }
    response {
        status 429
        json { error "Too many requests" }
    }
}

// To block a known bad crawler, uncomment and adjust -- note that blocking
// "curl/" here would also block your own terminal tests:
//
// rule "block bots" {
//     match "/**"
//     user_agent { block ["scrapy", "semrushbot"] }
//     response { status 403 html "<h1>403</h1>" }
// }
`);
  await writeFile(join(dir, "middleware.twm"), middlewareTwm);
  console.log("  \u2713 middleware.twm (bot-guard rule)");

  // ---- lib ----
  const utilsTs = T(`/** Shared helpers for pages and route handlers. */

export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function slugify(text: string): string {
  return text.toLowerCase().trim().replace(/\\s+/g, "-")
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return text.slice(0, max - 1) + "\\u2026"
}
`);
  await writeFile(join(dir, "lib", "utils.ts"), utilsTs);
  console.log("  \u2713 lib/utils.ts (helpers)");

  const counterTs = T(`/** A tiny module-state counter -- makes the cache windows visible. */

let n = 0

export function next(): number {
  n += 1
  return n
}

export function current(): number {
  return n
}
`);
  await writeFile(join(dir, "lib", "counter.ts"), counterTs);
  console.log("  \u2713 lib/counter.ts (module state)");

  const postsTs = T(`/** Starter post data -- the shape a real app would fetch or query. */

export type Post = {
  slug: string
  title: string
  minutes: number
  blurb: string
}

export const POSTS: Post[] = [
  { slug: "hello-world", title: "Getting started with TW", minutes: 2,
    blurb: "What the scaffold gives you and where each piece lives." },
  { slug: "routing", title: "Folders are routes", minutes: 3,
    blurb: "page.tw files are routes; [slug] directories are dynamic segments." },
  { slug: "caching", title: "The three cache windows", minutes: 4,
    blurb: "HIT, STALE, and MISS -- and why the middle one is the whole trick." },
]

export function findPost(slug: string): Post | null {
  return POSTS.find((p) => p.slug === slug) ?? null
}
`);
  await writeFile(join(dir, "lib", "posts.ts"), postsTs);
  console.log("  \u2713 lib/posts.ts (typed data)");

  // ---- tests ----
  const apiTest = T(`import { test, expect } from "bun:test"
import { slugify, truncate, formatDate } from "../lib/utils.ts"
import { POSTS, findPost } from "../lib/posts.ts"

// Real tests for the code this scaffold ships -- run them with \`bun test\`.
// Add your own below; each one is a template for testing part of your app.

test("slugify makes URL-safe slugs", () => {
  expect(slugify("Hello World")).toBe("hello-world")
})

test("truncate keeps short text and clips long text", () => {
  expect(truncate("short", 10)).toBe("short")
  expect(truncate("a much longer string", 10)).toHaveLength(10)
})

test("formatDate returns YYYY-MM-DD", () => {
  expect(formatDate(new Date("2026-01-02T03:04:05Z"))).toBe("2026-01-02")
})

test("every shipped post is findable by its slug", () => {
  for (const post of POSTS) {
    expect(findPost(post.slug)?.title).toBe(post.title)
  }
  expect(findPost("nope")).toBeNull()
})
`);
  await writeFile(join(dir, "tests", "api.test.ts"), apiTest);
  console.log("  \u2713 tests/api.test.ts (runnable)");

  // ---- extras ----
  const tsconfig = T(`{
  "compilerOptions": {
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "types": ["@types/bun"]
  },
  "include": ["lib/**/*.ts", "tests/**/*.ts"]
}
`);
  await writeFile(join(dir, "tsconfig.json"), tsconfig);
  console.log("  \u2713 tsconfig.json");

  const robots = T(`User-agent: *
Allow: /
`);
  await writeFile(join(dir, "public", "robots.txt"), robots);
  console.log("  \u2713 public/robots.txt");
}


async function createMinimalProject(dir: string, name: string): Promise<void> {
  const layoutTw = `import "@./style/global.tss"

html {
  head {
    meta charset "utf-8"
    meta name "viewport" content "width=device-width, initial-scale=1"
    title "{page.title}"
  }
  body {
    header.top {
      span.brand "${name}"
    }
    main {
      slot { }
    }
    footer.foot {
      p "Built with TW Framework"
    }
  }
}
`;

  await writeFile(join(dir, "home", "layout.tw"), layoutTw);
  console.log("  \u2713 home/layout.tw");

  const pageTw = `import "@./style/home.tss"

page {
  title "${name}"
  render static
}

section.hero {
  h1 "${name}"
  p "A small starter. Edit home/page.tw and the page rebuilds."
  a.cta href "/about" "Read more"
}
`;

  await writeFile(join(dir, "home", "page.tw"), pageTw);
  console.log("  \u2713 home/page.tw");

  const aboutTw = `import "@./style/home.tss"

page {
  title "About -- ${name}"
  render static
}

section.hero {
  h1 "About"
  p "This is the second page. Add routes by adding a folder with a page.tw."
  a.cta href "/" "Back home"
}
`;

  await writeFile(join(dir, "home", "about", "page.tw"), aboutTw);
  console.log("  \u2713 home/about/page.tw");

  const globalTss = `* { margin 0; padding 0; box-sizing border-box }

body {
  font-family system-ui, sans-serif
  color #111827
  background #ffffff
  d flex
  flex-direction column
  min-height 100vh
  line-height 1.6
}

main { flex 1; width 100% }
`;

  await writeFile(join(dir, "style", "global.tss"), globalTss);
  console.log("  \u2713 style/global.tss");

  // style/home.tss -- imported by the two pages above, so the import never
  // dangles and the page does not fall back to unstyled text.
  const homeTss = `.top {
  maxw 960px
  m 0 auto
  p 20px
  d flex
  align-items center
}

.brand {
  fs 1.05rem
  fw 600
  letter-spacing -0.01em
}

.foot {
  maxw 960px
  m 0 auto
  p 20px
  c #6b7280
  fs 0.875rem
}

.hero {
  maxw 960px
  m 0 auto
  p 72px 20px
  d flex
  flex-direction column
  gap 16px
  align-items flex-start
}

.hero h1 {
  fs 2.5rem
  lh 1.15
  letter-spacing -0.02em
}

.hero p {
  c #4b5563
  fs 1.0625rem
  maxw 52ch
}

.cta {
  c #ffffff
  bg #111827
  br 8px
  p 10px 18px
  fs 0.9375rem
  text-decoration none
}

.cta:hover { bg #374151 }
`;
  await writeFile(join(dir, "style", "home.tss"), homeTss);
  console.log("  \u2713 style/home.tss");
}

// --- Blog Template -----------------------------------------------------

async function createBlogProject(dir: string, name: string): Promise<void> {
  for (const d of [["home"], ["home", "about"], ["home", "blog", "[slug]"], ["home", "api", "posts"], ["home", "api", "posts", "[slug]"], ["components"], ["lib"], ["style"]]) {
    await mkdir(join(dir, ...d), { recursive: true });
  }

  const layoutTw = `import "@./style/global.tss"
import "@./style/site.tss"

html {
  head {
    meta charset "utf-8"
    meta name "viewport" content "width=device-width, initial-scale=1"
    title "{page.title}"
  }
  body {
    header.site-header {
      a.brand "${name}" { href "/" }
      nav.site-nav {
        a.nav-link "Posts" { href "/" }
        a.nav-link "About" { href "/about" }
      }
    }
    main.site-main {
      slot { }
    }
    footer.site-footer {
      p "Built with TW Framework"
    }
  }
}
`;
  await writeFile(join(dir, "home", "layout.tw"), layoutTw);
  console.log("  \u2713 home/layout.tw");

  const pageTw = `import "@./style/home.tss"
import PostCard from "@./components/PostCard.tw"
import { posts } from "@./lib/posts"

page {
  title "${name} -- Posts"
  render static
}

section.hero {
  h1 "Latest posts"
  p "Short notes on routing, caching and the compiler."
}

section.post-list {
  {posts.map(post =>
    PostCard { slug "{post.slug}" title "{post.title}" excerpt "{post.excerpt}" date "{post.date}" }
  )}
}
`;
  await writeFile(join(dir, "home", "page.tw"), pageTw);
  console.log("  \u2713 home/page.tw");

  const aboutTw = `import "@./style/home.tss"

page {
  title "About -- ${name}"
  render static
}

section.hero {
  h1 "About"
  p "A blog built with TW Framework. Posts live in lib/posts.ts; each one is a route under /blog."
}
`;
  await writeFile(join(dir, "home", "about", "page.tw"), aboutTw);
  console.log("  \u2713 home/about/page.tw");

  const postTw = `import "@./style/post.tss"
import { getPost } from "@./lib/posts"

page {
  title "Post"
  render ssr
}

article.post {
  h1 "{getPost(params.slug).title}"
  p.meta "{getPost(params.slug).date}"
  p "{getPost(params.slug).body}"
  a.nav-link "\u2190 All posts" { href "/" }
}
`;
  await writeFile(join(dir, "home", "blog", "[slug]", "page.tw"), postTw);
  console.log("  \u2713 home/blog/[slug]/page.tw");

  const notFoundTw = `import "@./style/home.tss"

page {
  title "Not found"
  render static
}

section.hero {
  h1 "404"
  p "That post is not here."
  a.nav-link "\u2190 Back to posts" { href "/" }
}
`;
  await writeFile(join(dir, "home", "not-found.tw"), notFoundTw);
  console.log("  \u2713 home/not-found.tw");

  const headerTw = `// Site header. The layout owns the markup; this component is the reusable
// version for pages that want it inline.
export default function Header() {
}
`;
  await writeFile(join(dir, "components", "Header.tw"), headerTw);
  console.log("  \u2713 components/Header.tw");

  const postCardTw = `import "@./style/card.tss"

export default function PostCard() {
  article.card {
    h2 "{title}"
    p.card-excerpt "{excerpt}"
    p.card-meta "{date}"
    a.card-link "Read" { href "/blog/{slug}" }
  }
}
`;
  await writeFile(join(dir, "components", "PostCard.tw"), postCardTw);
  console.log("  \u2713 components/PostCard.tw");

  const postsTs = `export interface Post {
  slug: string;
  title: string;
  excerpt: string;
  date: string;
  body: string;
}

export const posts: Post[] = [
  {
    slug: "hello",
    title: "Hello, TW Framework",
    excerpt: "A page is a page.tw file. The folder decides the route.",
    date: "2026-01-01",
    body: "Every page.tw under home/ is a route. home/page.tw is /, home/about/page.tw is /about, and home/blog/[slug]/page.tw is /blog/:slug.",
  },
  {
    slug: "caching",
    title: "Cache windows",
    excerpt: "revalidate tells the render cache how long an entry stays fresh.",
    date: "2026-01-08",
    body: "Add a cache block to a page or a fn cached handler and the render cache keeps the output until revalidate passes.",
  },
  {
    slug: "tss",
    title: "TSS in one paragraph",
    excerpt: "Shorthands compile to real CSS. Unknown tokens are a warning, not silence.",
    date: "2026-01-15",
    body: "p 16px becomes padding: 16px. A token that is neither a shorthand nor a CSS property is reported as TW318 so it never disappears quietly.",
  },
];

export function getPost(slug: string): Post {
  return posts.find((p) => p.slug === slug) ?? posts[0];
}
`;
  await writeFile(join(dir, "lib", "posts.ts"), postsTs);
  console.log("  \u2713 lib/posts.ts");

  const apiTw = `// GET /api/posts -- the same list the home page renders.
import { posts } from "../../../../lib/posts"

export async function GET() {
  return Response.json({ count: posts.length, posts: posts.map((p) => ({ slug: p.slug, title: p.title })) })
}
`;
  await writeFile(join(dir, "home", "api", "posts", "route.twm"), apiTw);
  console.log("  \u2713 home/api/posts/route.twm");

  const apiOneTw = `// GET /api/posts/:slug -- one post.
import { getPost } from "../../../../../lib/posts"

export async function GET(request) {
  const slug = new URL(request.url).pathname.split("/").pop()
  return Response.json(getPost(slug))
}
`;
  await writeFile(join(dir, "home", "api", "posts", "[slug]", "route.twm"), apiOneTw);
  console.log("  \u2713 home/api/posts/[slug]/route.twm");

  const globalTss = `* { margin 0; padding 0; box-sizing border-box }

body {
  font-family system-ui, sans-serif
  color #111827
  background #ffffff
  line-height 1.6
}
`;
  await writeFile(join(dir, "style", "global.tss"), globalTss);
  console.log("  \u2713 style/global.tss");

  const siteTss = `.site-header {
  maxw 720px
  m 0 auto
  p 20px
  d flex
  align-items center
  justify-content space-between
  border-bottom 1px solid #e5e7eb
}

.brand {
  fs 1.05rem
  fw 600
  c #111827
  text-decoration none
}

.site-nav {
  d flex
  gap 16px
}

.nav-link {
  c #4b5563
  fs 0.9375rem
  text-decoration none
}

.nav-link:hover { c #111827 }

.site-main {
  maxw 720px
  m 0 auto
  p 32px 20px
}

.site-footer {
  maxw 720px
  m 0 auto
  p 20px
  c #6b7280
  fs 0.875rem
  border-top 1px solid #e5e7eb
}
`;
  await writeFile(join(dir, "style", "site.tss"), siteTss);
  console.log("  \u2713 style/site.tss");

  const homeTss = `.hero {
  mb 32px
}

.hero h1 {
  fs 2rem
  lh 1.2
  letter-spacing -0.02em
  mb 8px
}

.hero p {
  c #4b5563
  maxw 52ch
}

.post-list {
  d flex
  flex-direction column
  gap 16px
}
`;
  await writeFile(join(dir, "style", "home.tss"), homeTss);
  console.log("  \u2713 style/home.tss");

  const postTss = `.post h1 {
  fs 1.75rem
  lh 1.25
  mb 8px
}

.post .meta {
  c #6b7280
  fs 0.875rem
  mb 24px
}

.post p {
  maxw 68ch
  mb 16px
}
`;
  await writeFile(join(dir, "style", "post.tss"), postTss);
  console.log("  \u2713 style/post.tss");

  const cardTss = `.card {
  border 1px solid #e5e7eb
  br 10px
  p 18px
}

.card h2 {
  fs 1.125rem
  mb 6px
}

.card-excerpt {
  c #4b5563
  fs 0.9375rem
  mb 8px
}

.card-meta {
  c #9ca3af
  fs 0.8125rem
  mb 10px
}

.card-link {
  c #111827
  fs 0.9375rem
  fw 500
  text-decoration none
}
`;
  await writeFile(join(dir, "style", "card.tss"), cardTss);
  console.log("  \u2713 style/card.tss");

  const readme = `# ${name}

A blog built with TW Framework.

## Run

\`\`\`bash
npm run dev
\`\`\`

## Routes

| Path | File |
|------|------|
| \`/\` | \`home/page.tw\` |
| \`/about\` | \`home/about/page.tw\` |
| \`/blog/:slug\` | \`home/blog/[slug]/page.tw\` |
| \`/api/posts\` | \`home/api/posts/route.twm\` |
| \`/api/posts/:slug\` | \`home/api/posts/[slug]/route.twm\` |

Posts live in \`lib/posts.ts\`.
`;
  await writeFile(join(dir, "README.md"), readme);
  console.log("  \u2713 README.md");
}

async function createDashboardProject(dir: string, name: string): Promise<void> {
  for (const d of [["home"], ["home", "settings"], ["home", "reports"], ["home", "api", "stats"], ["components"], ["style"]]) {
    await mkdir(join(dir, ...d), { recursive: true });
  }

  const layoutTw = `import "@./style/global.tss"
import "@./style/dashboard.tss"

html {
  head {
    meta charset "utf-8"
    meta name "viewport" content "width=device-width, initial-scale=1"
    title "{page.title}"
  }
  body {
    div.dashboard {
      aside.sidebar {
        h3.sidebar-title "${name}"
        nav.sidebar-nav {
          a.nav-link "Overview" { href "/" }
          a.nav-link "Reports" { href "/reports" }
          a.nav-link "Settings" { href "/settings" }
        }
      }
      div.shell {
        header.shell-header {
          h2.page-title "{page.title}"
          span.user "Signed in as demo"
        }
        main.main-content {
          slot { }
        }
      }
    }
  }
}
`;
  await writeFile(join(dir, "home", "layout.tw"), layoutTw);
  console.log("  \u2713 home/layout.tw");

  const pageTw = `import "@./style/cards.tss"
import StatCard from "@./components/StatCard.tw"

page {
  title "Overview"
  render static
}

section.stat-grid {
  StatCard { label "Revenue" value "$48,210" delta "+12.4%" }
  StatCard { label "Orders" value "1,284" delta "+3.1%" }
  StatCard { label "Visitors" value "92,450" delta "-1.8%" }
  StatCard { label "Refund rate" value "0.9%" delta "+0.1%" }
}

section.panel {
  h2 "Recent activity"
  p "Orders and signups from the last 24 hours land here."
}
`;
  await writeFile(join(dir, "home", "page.tw"), pageTw);
  console.log("  \u2713 home/page.tw");

  const reportsTw = `import "@./style/cards.tss"

page {
  title "Reports"
  render static
}

section.panel {
  h2 "Reports"
  p "Weekly and monthly summaries. Wire a route under home/api/ for the numbers."
}

section.stat-grid {
  div.stat {
    p.stat-label "This week"
    p.stat-value "12,480"
  }
  div.stat {
    p.stat-label "This month"
    p.stat-value "48,910"
  }
}
`;
  await writeFile(join(dir, "home", "reports", "page.tw"), reportsTw);
  console.log("  \u2713 home/reports/page.tw");

  const settingsTw = `import "@./style/cards.tss"

page {
  title "Settings"
  render static
}

state {
  name = "Demo Account"
  email = "demo@example.com"
}

section.panel {
  h2 "Profile"
  div.field {
    label "Name"
    input.text type "text" value "{name}"
  }
  div.field {
    label "Email"
    input.text type "email" value "{email}"
  }
  button.btn "Save changes"
}
`;
  await writeFile(join(dir, "home", "settings", "page.tw"), settingsTw);
  console.log("  \u2713 home/settings/page.tw");

  const notFoundTw = `import "@./style/cards.tss"

page {
  title "Not found"
  render static
}

section.panel {
  h2 "404"
  p "That page is not part of the dashboard."
  a.nav-link "Back to overview" { href "/" }
}
`;
  await writeFile(join(dir, "home", "not-found.tw"), notFoundTw);
  console.log("  \u2713 home/not-found.tw");

  const statCardTw = `import "@./style/cards.tss"

export default function StatCard() {
  div.stat {
    p.stat-label "{label}"
    p.stat-value "{value}"
    p.stat-delta "{delta}"
  }
}
`;
  await writeFile(join(dir, "components", "StatCard.tw"), statCardTw);
  console.log("  \u2713 components/StatCard.tw");

  const sidebarTw = `// Sidebar. The layout owns the markup; this component is the reusable version
// for pages that want the nav inline.
export default function Sidebar() {
}
`;
  await writeFile(join(dir, "components", "Sidebar.tw"), sidebarTw);
  console.log("  \u2713 components/Sidebar.tw");

  const apiTw = `// GET /api/stats -- the numbers behind the stat cards.
export async function GET() {
  return Response.json({
    revenue: 48210,
    orders: 1284,
    visitors: 92450,
    refundRate: 0.009,
  })
}
`;
  await writeFile(join(dir, "home", "api", "stats", "route.twm"), apiTw);
  console.log("  \u2713 home/api/stats/route.twm");

  const globalTss = `* { margin 0; padding 0; box-sizing border-box }

body {
  font-family system-ui, sans-serif
  color #111827
  background #f9fafb
  line-height 1.6
}
`;
  await writeFile(join(dir, "style", "global.tss"), globalTss);
  console.log("  \u2713 style/global.tss");

  const dashboardTss = `.dashboard {
  d flex
  min-height 100vh
}

.sidebar {
  w 240px
  bg #111827
  c #e5e7eb
  p 20px
  d flex
  flex-direction column
  gap 20px
}

.sidebar-title {
  fs 1rem
  fw 600
  c #ffffff
}

.sidebar-nav {
  d flex
  flex-direction column
  gap 4px
}

.sidebar-nav .nav-link {
  c #9ca3af
  fs 0.9375rem
  text-decoration none
  p 8px 10px
  br 6px
}

.sidebar-nav .nav-link:hover {
  bg #1f2937
  c #ffffff
}

.shell {
  flex 1
  d flex
  flex-direction column
}

.shell-header {
  d flex
  align-items center
  justify-content space-between
  p 18px 28px
  bg #ffffff
  border-bottom 1px solid #e5e7eb
}

.page-title {
  fs 1.125rem
  fw 600
}

.user {
  c #6b7280
  fs 0.875rem
}

.main-content {
  p 28px
}
`;
  await writeFile(join(dir, "style", "dashboard.tss"), dashboardTss);
  console.log("  \u2713 style/dashboard.tss");

  const cardsTss = `.stat-grid {
  d grid
  grid-template-columns repeat(4, 1fr)
  gap 16px
  mb 24px
}

.stat {
  bg #ffffff
  border 1px solid #e5e7eb
  br 10px
  p 18px
}

.stat-label {
  c #6b7280
  fs 0.8125rem
  mb 6px
}

.stat-value {
  fs 1.5rem
  fw 600
  letter-spacing -0.01em
}

.stat-delta {
  c #059669
  fs 0.8125rem
  mt 6px
}

.panel {
  bg #ffffff
  border 1px solid #e5e7eb
  br 10px
  p 20px
  mb 20px
}

.panel h2 {
  fs 1rem
  fw 600
  mb 8px
}

.panel p {
  c #4b5563
  fs 0.9375rem
}

.field {
  d flex
  flex-direction column
  gap 6px
  mb 14px
}

.field label {
  fs 0.875rem
  c #374151
}

.text {
  p 8px 10px
  border 1px solid #d1d5db
  br 6px
  fs 0.9375rem
}

.btn {
  bg #111827
  c #ffffff
  p 9px 16px
  br 6px
  fs 0.9375rem
  border none
}
`;
  await writeFile(join(dir, "style", "cards.tss"), cardsTss);
  console.log("  \u2713 style/cards.tss");

  const readme = `# ${name}

A dashboard built with TW Framework.

## Run

\`\`\`bash
npm run dev
\`\`\`

## Routes

| Path | File |
|------|------|
| \`/\` | \`home/page.tw\` |
| \`/reports\` | \`home/reports/page.tw\` |
| \`/settings\` | \`home/settings/page.tw\` |
| \`/api/stats\` | \`home/api/stats/route.twm\` |

The sidebar and header come from \`home/layout.tw\`.
`;
  await writeFile(join(dir, "README.md"), readme);
  console.log("  \u2713 README.md");
}
