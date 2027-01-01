/**
 * tw dev -- Development server.
 * Core router: serves .tw pages, .twm API routes, static files.
 * Reads middleware.twm for route protection rules.
 * No business logic -- all app code lives in home/, lib/, components/.
 */

import { join, resolve, dirname } from "node:path";
import { MIME_TYPES, withCharset } from "@tw/shared";
import { rewriteTempPaths, rewriteError } from "@tw/shared/tw/error-paths";
import { devErrorPage, CLIENT_OVERLAY_SCRIPT } from "../dev-overlay";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { scanComponents as scanComponentsShared, collectPrivateComponentDirs } from "../components";
// Same render-mode extraction `tw build` uses, so dev emits the same manifests.
import { extractRenderMode, csrifyHtml, csrScriptKey } from "./build";

// --- Compiler loader ---------------------------------------------------------

function findCompilerPath(): string {
  const fileUrl = import.meta.url.replace("file://", "");
  const cmdDir = fileUrl.substring(0, fileUrl.lastIndexOf("/"));
  const candidates = [
    resolve(cmdDir, "../../../../packages/compiler/tw/index.ts"),
    resolve(process.cwd(), "packages/compiler/tw/index.ts"),
    resolve(process.cwd(), "node_modules/tw-framework/packages/compiler/tw/index.ts"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return resolve(process.cwd(), "packages/compiler/tw/index.ts");
}

let _tssDiagnostics: any;
let { compileSync, registerComponentTemplate, clearComponentRegistry, generateWithLayout, generateWithLayoutChain, compileTSS: _compileTSS, beginCssRouteCapture, endCssRouteCapture, getCapturedCssRoutes, getCssChunks, hashCss, routeToCssName } = { compileSync: null, registerComponentTemplate: null, clearComponentRegistry: null, generateWithLayout: null, generateWithLayoutChain: null, compileTSS: null, beginCssRouteCapture: null, endCssRouteCapture: null, getCapturedCssRoutes: null, getCssChunks: null, hashCss: null, routeToCssName: null };
try {
  const _m = await import("../../../../packages/compiler/tw/index.ts");
  compileSync = _m.compileSync; registerComponentTemplate = _m.registerComponentTemplate;
  clearComponentRegistry = _m.clearComponentRegistry; generateWithLayout = _m.generateWithLayout;
  generateWithLayoutChain = _m.generateWithLayoutChain; _compileTSS = _m.compileTSS; _tssDiagnostics = _m.tssDiagnostics; beginCssRouteCapture = _m.beginCssRouteCapture; endCssRouteCapture = _m.endCssRouteCapture; getCapturedCssRoutes = _m.getCapturedCssRoutes; getCssChunks = _m.getCssChunks; hashCss = _m.hashCss; routeToCssName = _m.routeToCssName;
} catch {
  const _m: any = await import(findCompilerPath());
  compileSync = _m.compileSync; registerComponentTemplate = _m.registerComponentTemplate;
  clearComponentRegistry = _m.clearComponentRegistry; generateWithLayout = _m.generateWithLayout;
  generateWithLayoutChain = _m.generateWithLayoutChain; _compileTSS = _m.compileTSS; _tssDiagnostics = _m.tssDiagnostics; beginCssRouteCapture = _m.beginCssRouteCapture; endCssRouteCapture = _m.endCssRouteCapture; getCapturedCssRoutes = _m.getCapturedCssRoutes; getCssChunks = _m.getCssChunks; hashCss = _m.hashCss; routeToCssName = _m.routeToCssName;
}

// Route stylesheets captured per request: <name> -> css, served at /assets/.
const DEV_CSS_FILES = new Map<string, string>();
/** CSR markup files served at /__tw_csr_<key>.js (key = hash of the html). */
const DEV_CSR_FILES = new Map<string, string>();

/** Build this route's stylesheet (content-hashed) and return it linked into <head>. */
function injectDevCss(html: string, route: string): string {
  try {
    if (typeof getCapturedCssRoutes !== "function" || typeof getCssChunks !== "function") return html;
    const ids = getCapturedCssRoutes().get(route);
    if (!ids || ids.length === 0) return html;
    const chunks = getCssChunks();
    const css = ids.map((id: string) => chunks.get(id)).filter(Boolean).join("\n");
    if (!css) return html;
    const name = routeToCssName(route) + "." + hashCss(css) + ".css";
    DEV_CSS_FILES.set(name, css);
    return html.replace("</head>", `  <link rel="stylesheet" href="/assets/${name}">\n</head>`);
  } catch { return html; }
}

// --- Route helpers ------------------------------------------------------------

/**
 * Resolve a pathname to a file inside home/ -- supports ALL documented
 * routing patterns: exact dirs, route groups (marketing)/, dynamic [param],
 * catch-all [...rest] (1+ segments) and optional catch-all [[...cat]] (0+).
 */
function resolveHomeFile(homeDir: string, pathname: string, leafNames: string[]): { file: string; params: Record<string, string> } | null {
  const segments = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const isDir = (p: string) => {
    try { return existsSync(p) && statSync(p).isDirectory(); } catch { return false; }
  };
  const listDir = (p: string): string[] => {
    try { return existsSync(p) ? readdirSync(p) : []; } catch { return []; }
  };

  function walk(dir: string, i: number, params: Record<string, string>): { file: string; params: Record<string, string> } | null {
    // Consumed all segments: check leaf files here
    if (i >= segments.length) {
      for (const leaf of leafNames) {
        const f = join(dir, leaf);
        if (existsSync(f)) return { file: f, params };
      }
      // Optional catch-all with zero remaining segments
      for (const entry of listDir(dir)) {
        const m = /^\[\[\.\.\.(.+)\]\]$/.exec(entry);
        if (m && isDir(join(dir, entry))) {
          for (const leaf of leafNames) {
            const f = join(dir, entry, leaf);
            if (existsSync(f)) return { file: f, params: { ...params, [m[1]]: "" } };
          }
        }
      }
      return null;
    }

    const seg = segments[i];

    // 1. Exact directory
    const exact = join(dir, seg);
    if (isDir(exact)) {
      const r = walk(exact, i + 1, params);
      if (r) return r;
    }

    // 2. Route groups (name)/ -- same segment, hidden folder
    for (const entry of listDir(dir)) {
      if (/^\(.*\)$/.test(entry) && isDir(join(dir, entry))) {
        const r = walk(join(dir, entry), i, params);
        if (r) return r;
      }
    }

    // 3. Dynamic [param] directory
    for (const entry of listDir(dir)) {
      const m = /^\[([^\].]+)\]$/.exec(entry);
      if (m && isDir(join(dir, entry))) {
        const r = walk(join(dir, entry), i + 1, { ...params, [m[1]]: seg });
        if (r) return r;
      }
    }

    // 4. Catch-all [...rest] (1+ segments) and optional [[...rest]] (0+, handled above for zero)
    for (const entry of listDir(dir)) {
      const m = /^\[\.\.\.(.+)\]$/.exec(entry) || /^\[\[\.\.\.(.+)\]\]$/.exec(entry);
      if (m && isDir(join(dir, entry))) {
        for (const leaf of leafNames) {
          const f = join(dir, entry, leaf);
          if (existsSync(f)) return { file: f, params: { ...params, [m[1]]: segments.slice(i).join("/") } };
        }
      }
    }

    // 5. seg.tw file at this level (last segment only)
    if (i === segments.length - 1) {
      const f = join(dir, seg + ".tw");
      if (existsSync(f)) return { file: f, params };
    }
    return null;
  }

  return walk(homeDir, 0, {});
}

/** Find the nearest layout.tw walking from dir up to homeDir. */
function findLayoutDev(dir: string, homeDir: string): string | null {
  let cur = dir;
  const homeAbs = resolve(homeDir);
  for (let i = 0; i < 16; i++) {
    const cand = join(cur, "layout.tw");
    if (existsSync(cand)) return cand;
    if (resolve(cur) === homeAbs) break;
    const parent = resolve(cur, "..");
    if (parent === resolve(cur) || !parent.startsWith(homeAbs)) break;
    cur = parent;
  }
  return null;
}

// --- Component scanner -------------------------------------------------------
// Scans components/ directory, compiles each .tw file, registers in codegen registry.
// This allows <Header /> or Header { } in pages to inline the component's HTML.

// Component-registry seeding lives in ../components so `tw build`, `tw dev`
// and `tw check` all resolve components the same way.
function scanComponents(rootDir: string): void {
  scanComponentsShared(
    rootDir,
    { compileSync, registerComponentTemplate, clearComponentRegistry },
    undefined,
    (_name, message) => console.log("    Warning: Failed to compile a component: " + message),
  );
}

// Re-scan components when the components/ dir changes (added/edited files),
// so newly created components work without restarting `tw dev`.
let _compSignature = "";
function rescanComponentsIfNeeded(rootDir: string): void {
  let sig = "";
  const addDir = (dir: string) => {
    try {
      for (const f of readdirSync(dir).filter(f => f.endsWith(".tw"))) {
        sig += dir + "/" + f + ":" + statSync(join(dir, f)).mtimeMs + ";";
      }
    } catch { /* no dir */ }
  };
  addDir(join(rootDir, "components"));
  const privDirs: string[] = [];
  collectPrivateComponentDirs(join(rootDir, "home"), privDirs);
  for (const d of privDirs) addDir(d);
  if (sig !== _compSignature) {
    _compSignature = sig;
    scanComponents(rootDir);
  }
}

// --- Default CSS --------------------------------------------------------------

const DEFAULT_CSS = `
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; line-height: 1.6; color: #333; }
.container { max-width: 1200px; margin: 0 auto; padding: 0 20px; }
a { text-decoration: none; color: inherit; }
ul { list-style: none; }
img { max-width: 100%; height: auto; }
.site-header { background: #1a1a2e; color: #fff; padding: 1rem 0; position: sticky; top: 0; z-index: 100; }
.navbar { display: flex; justify-content: space-between; align-items: center; }
.logo { font-size: 1.5rem; font-weight: bold; color: #e94560; }
.nav-links { display: flex; gap: 2rem; }
.nav-links a { color: #fff; transition: color 0.3s; }
.nav-links a:hover { color: #e94560; }
.hero { background: linear-gradient(135deg, #1a1a2e, #16213e); color: #fff; padding: 4rem 0; text-align: center; }
.hero h1 { font-size: 2.5rem; margin-bottom: 1rem; }
.hero p { font-size: 1.2rem; margin-bottom: 2rem; opacity: 0.9; }
.btn { display: inline-block; background: #e94560; color: #fff; padding: 0.75rem 2rem; border-radius: 8px; font-weight: 600; transition: background 0.3s; cursor: pointer; border: none; font-size: 1rem; }
.btn:hover { background: #c73e54; }
.features .container { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 2rem; }
.features { padding: 4rem 0; background: #f8f9fa; }
.features h2 { text-align: center; margin-bottom: 3rem; }
.feature-card { text-align: center; padding: 2rem; }
.feature-card img { width: 64px; height: 64px; margin-bottom: 1rem; }
.products, .products-page { padding: 4rem 0; }
.products h2, .products-page h1 { text-align: center; margin-bottom: 3rem; }
.product-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 2rem; }
.product-card { background: #fff; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden; transition: transform 0.3s, box-shadow 0.3s; }
.product-card:hover { transform: translateY(-4px); box-shadow: 0 8px 24px rgba(0,0,0,0.1); }
.product-card img { width: 100%; height: 200px; object-fit: cover; background: #f0f0f0; }
.product-info { padding: 1.5rem; }
.product-info p { color: #666; margin-bottom: 0.5rem; }
.product-info p.price { color: #e94560; font-weight: 700; font-size: 1.2rem; margin-bottom: 1rem; }
.newsletter { background: #1a1a2e; color: #fff; padding: 4rem 0; text-align: center; }
.newsletter h2 { margin-bottom: 1rem; }
.newsletter p { margin-bottom: 2rem; opacity: 0.9; }
.newsletter form { display: flex; gap: 1rem; justify-content: center; }
.newsletter input { padding: 0.75rem 1.5rem; border: none; border-radius: 8px; min-width: 300px; font-size: 1rem; }
.newsletter button { cursor: pointer; border: none; font-size: 1rem; }
.about { padding: 4rem 0; }
.about h1 { text-align: center; margin-bottom: 2rem; }
.about-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 2rem; margin: 3rem 0; }
.about-card { background: #f8f9fa; padding: 2rem; border-radius: 12px; text-align: center; }
.about-card h3 { color: #e94560; margin-bottom: 1rem; }
.stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 2rem; text-align: center; }
.stat h2 { font-size: 2.5rem; color: #e94560; }
.contact { padding: 4rem 0; }
.contact h1 { text-align: center; margin-bottom: 1rem; }
.contact-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3rem; }
.contact-info, .contact-form { padding: 2rem; background: #f8f9fa; border-radius: 12px; }
.contact-info h3, .contact-form h3 { margin-bottom: 1.5rem; color: #e94560; }
.contact-form form { display: flex; flex-direction: column; gap: 1rem; }
.contact-form input { padding: 0.75rem 1rem; border: 1px solid #ddd; border-radius: 8px; font-size: 1rem; }
.contact-form input:focus { outline: none; border-color: #e94560; }
.contact-form button { align-self: flex-start; cursor: pointer; border: none; font-size: 1rem; }
.site-footer { background: #1a1a2e; color: #fff; padding: 3rem 0 1rem; }
.site-footer .container { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 2rem; }
.footer-col h4 { margin-bottom: 1rem; color: #e94560; }
.footer-col p, .footer-col li { margin-bottom: 0.5rem; opacity: 0.8; }
.footer-col a { color: #fff; }
.footer-col a:hover { color: #e94560; }
.footer-bottom { text-align: center; padding-top: 2rem; margin-top: 2rem; border-top: 1px solid #333; opacity: 0.6; }
.login-page { min-height: 70vh; display: flex; align-items: center; justify-content: center; }
.login-box { background: #fff; padding: 3rem; border-radius: 16px; box-shadow: 0 4px 24px rgba(0,0,0,0.1); max-width: 400px; width: 100%; text-align: center; }
.login-box h1 { margin-bottom: 0.5rem; color: #1a1a2e; }
.login-box > p { color: #666; margin-bottom: 2rem; }
.login-box form { display: flex; flex-direction: column; gap: 1rem; }
.login-box input { padding: 0.75rem 1rem; border: 1px solid #ddd; border-radius: 8px; font-size: 1rem; }
.login-box input:focus { outline: none; border-color: #e94560; }
.login-box button { margin-top: 0.5rem; }
.login-hint { margin-top: 1.5rem; font-size: 0.85rem; color: #999; }
.login-error { background: #fee; color: #c33; padding: 0.75rem 1rem; border-radius: 8px; margin-bottom: 1rem; font-size: 0.9rem; border: 1px solid #fcc; }
.back-link { display: inline-block; margin-top: 1rem; color: #e94560; font-size: 0.9rem; }
.admin-panel { padding: 2rem 0; }
.admin-header { text-align: center; margin-bottom: 3rem; }
.admin-header h1 { color: #1a1a2e; margin-bottom: 0.5rem; }
.admin-header p { color: #666; }
.admin-stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 1.5rem; margin-bottom: 3rem; }
.stat-card { background: #f8f9fa; border-radius: 12px; padding: 1.5rem; text-align: center; border-top: 4px solid #e94560; }
.stat-card h3 { font-size: 0.85rem; color: #999; text-transform: uppercase; margin-bottom: 0.5rem; }
.stat-card p:first-of-type { font-size: 1.8rem; font-weight: 700; color: #1a1a2e; margin-bottom: 0.25rem; }
.stat-card p:last-child { font-size: 0.8rem; color: #888; }
.admin-section { margin-bottom: 3rem; }
.admin-section h2 { color: #1a1a2e; margin-bottom: 1rem; padding-bottom: 0.5rem; border-bottom: 2px solid #e94560; }
.rule-card { background: #f8f9fa; border-radius: 8px; padding: 1rem 1.5rem; margin-bottom: 0.75rem; border-left: 4px solid #e94560; }
.rule-card h3 { color: #e94560; margin-bottom: 0.5rem; }
.rule-card p { font-size: 0.85rem; color: #555; margin-bottom: 0.25rem; }
.lib-row, .config-row, .api-row, .test-row { display: flex; gap: 1rem; padding: 0.5rem 0; border-bottom: 1px solid #eee; align-items: baseline; }
.lib-row p:first-child, .config-row p:first-child, .api-row p:first-child, .test-row p:first-child { font-weight: 600; color: #1a1a2e; min-width: 150px; }
.lib-row p:last-child, .config-row p:last-child { color: #666; flex: 1; }
.api-row p { min-width: 50px; }
.api-row p:first-child { color: #e94560; }
.api-row p:nth-child(2) { color: #1a1a2e; min-width: 120px; }
.api-row p:last-child { color: #888; flex: 1; }
.test-row p:first-child { min-width: 150px; }
.test-row p:last-child { color: #2e7d32; font-weight: 600; }
.product-row { display: flex; gap: 1rem; padding: 0.5rem 0; border-bottom: 1px solid #eee; align-items: baseline; }
.product-row p:first-child { color: #999; min-width: 30px; }
.product-row p:nth-child(2) { font-weight: 600; min-width: 180px; }
.product-row p:nth-child(3) { color: #e94560; font-weight: 600; min-width: 100px; }
.product-row p:nth-child(4) { color: #666; min-width: 100px; }
.product-row p:last-child { color: #888; font-size: 0.85rem; }
@media (max-width: 768px) {
  .navbar { flex-direction: column; gap: 1rem; }
  .nav-links { flex-wrap: wrap; justify-content: center; gap: 1rem; }
  .contact-grid { grid-template-columns: 1fr; }
  .newsletter form { flex-direction: column; align-items: center; }
  .newsletter input { min-width: auto; width: 100%; max-width: 400px; }
  .dash-grid { grid-template-columns: 1fr; }
}
`;

// --- Placeholder image (1x1 PNG) ----------------------------------------------

const PLACEHOLDER_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

// --- Session Store (generic) --------------------------------------------------

const sessions = new Map<string, Record<string, any>>();
const SESSION_COOKIE = "tw_session";

function generateSessionId(): string {
  // Cryptographically random session ids -- predictable ids are hijackable.
  // crypto.randomUUID() is available in Bun, Node 19+ and all browsers.
  return crypto.randomUUID().replace(/-/g, "");
}

function getSession(req: Request): Record<string, any> | null {
  const cookie = req.headers.get("cookie") || "";
  const match = cookie.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`));
  if (!match) return null;
  const session = sessions.get(match[1]);
  if (!session) return null;
  if (Date.now() - (session._created || 0) > 3600000) {
    sessions.delete(match[1]);
    return null;
  }
  return session;
}

function createSession(data: Record<string, any>): string {
  const id = generateSessionId();
  // Prune expired sessions on write so a long-running dev server does not
  // accumulate entries for visitors who never came back.
  if (sessions.size > 100) {
    const now = Date.now();
    for (const [sid, s] of sessions) {
      if (now - (s._created || 0) > 3600000) sessions.delete(sid);
    }
  }
  sessions.set(id, { ...data, _created: Date.now() });
  return id;
}

function destroySession(req: Request): void {
  const cookie = req.headers.get("cookie") || "";
  const match = cookie.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`));
  if (match) sessions.delete(match[1]);
}

// --- Middleware loader --------------------------------------------------------
// Reads middleware.twm and extracts route protection rules.
// Format: rule "name" { match "/path/**" auth true redirect "/login" }

// Middleware rules are parsed by the PRODUCTION rule-DSL parser
// (twm-rules.ts, same as `tw serve`) so a middleware.twm behaves
// identically in dev and prod. The old regex parser here accepted an
// undocumented `auth true redirect "/x"` form that production rejects,
// and could not parse the documented `response { }` block form at all.
async function loadMiddlewareRules(mwPath: string): Promise<any[]> {
  try {
    const source = readFileSync(mwPath, "utf-8");
    const { parseRules } = await import("../../../../packages/server/tw/routing/twm-rules.ts");
    return parseRules(source);
  } catch (e: any) {
    console.log("    Middleware error: " + e.message);
    return [];
  }
}

// --- 404 ----------------------------------------------------------------------

function get404(): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>404 - Page Not Found</title><style>${DEFAULT_CSS}</style></head><body><div class="wrapper"><section class="hero"><div class="container"><h1>404</h1><p>Page not found</p><a class="btn" href="/">Go Home</a></div></section></div></body></html>`;
}

// --- Dev Command --------------------------------------------------------------

export async function devCommand(): Promise<void> {
  const args = process.argv.slice(3);
  let port: number | null = null;
  let host = "localhost";
  let hostSet = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--port" && args[i + 1]) port = parseInt(args[i + 1], 10);
    else if (args[i] === "--host" && args[i + 1]) { host = args[i + 1]; hostSet = true; }
  }

  const rootDir = process.cwd();

  // dev.* -- the fine-grained dev group. resolveDevOptions fills every field
  // with the framework default, so an unset field keeps today's behaviour.
  // `--port` / `--host` on the command line still win over the config.
  let devOpts: any = null;
  try {
    const cfgPath = join(rootDir, "tw.config.ts");
    let rawCfg: any = null;
    if (existsSync(cfgPath)) {
      const { twImportTs } = await import("@tw/shared/tw/node-import");
      const cfgMod: any = await twImportTs(cfgPath);
      rawCfg = cfgMod.default ?? cfgMod;
    }
    const { resolveDevOptions } = await import("@tw/shared");
    devOpts = resolveDevOptions(rawCfg ?? {});
  } catch { /* bare defaults */ }
  if (port === null && devOpts) port = devOpts.port;
  if (!hostSet && devOpts?.host) host = devOpts.host;
  if (port === null) port = 3000;

  // Image optimization: compiler transform config + dev /_tw/img handler
  let devImageHandler: { handle(r: Request): Promise<Response | null> } | null = null;
  try {
    const cfgPath2 = join(rootDir, "tw.config.ts");
    let cfgImages: any = null;
    if (existsSync(cfgPath2)) {
      try {
        const { twImportTs: _twImportTs2 } = await import("@tw/shared/tw/node-import");
        const cfgMod2: any = await _twImportTs2(cfgPath2);
        const cfg2 = cfgMod2.default ?? cfgMod2;
        cfgImages = cfg2?.images ?? null;
      } catch { /* defaults */ }
    }
    const { setBuiltinImageConfig } = await import("../../../../packages/compiler/tw/index.ts").catch(() => import(findCompilerPath()) as any) as any;
    setBuiltinImageConfig?.(cfgImages);
    const { createImageHandler } = await import("../../../../packages/image/tw/index.ts");
    devImageHandler = createImageHandler({ rootDir, config: cfgImages ?? undefined });
  } catch { /* images off in dev */ }

  // .env support: load KEY=VALUE lines into process.env (without overwriting)
  const envPath = join(rootDir, ".env");
  if (existsSync(envPath)) {
    try {
      for (const line of readFileSync(envPath, "utf-8").split("\n")) {
        const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
        if (m && !(m[1] in process.env)) {
          process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
        }
      }
      console.log("    Env: .env loaded");
    } catch { /* ignore */ }
  }

  // source directory -- config `source` (default `home/`); reassigned below once
  // the config is loaded so dev matches `tw build`.
  let homeDir = join(rootDir, "home");
  const publicDir = join(rootDir, "public");
  const stylePath = join(rootDir, "style.css");

  // TSS warnings are printed once per file, and again only when that file's
  // warnings change -- a rebuild after editing an unrelated page stays quiet.
  const tssWarned = new Map<string, string>();
  const reportTssWarnings = (file: string, src: string): void => {
    if (typeof _tssDiagnostics !== "function") return;
    let diags: any[] = [];
    try { diags = _tssDiagnostics(src, file) || []; } catch { return; }
    const sig = diags.map((d) => d.code + ":" + d.line + ":" + d.col).join(",");
    if ((tssWarned.get(file) ?? "") === sig) return;
    tssWarned.set(file, sig);
    for (const d of diags) {
      console.log("    \x1b[33m!\x1b[0m " + d.code + " line " + d.line + ", col " + d.col + ": " + d.message);
      console.log("      " + file);
    }
  };

  // Load CSS: documented convention is style/*.tss (see docs/project-tree.md)
  let css = DEFAULT_CSS;
  {
    const styleDir = join(rootDir, "style");
    const parts: string[] = [];
    if (existsSync(styleDir)) {
      for (const f of readdirSync(styleDir).filter(f => f.endsWith(".tss")).sort()) {
        try {
          const src = readFileSync(join(styleDir, f), "utf-8");
          parts.push(_compileTSS(src));
          reportTssWarnings(join(styleDir, f), src);
        }
        catch (e: any) { console.log("    Warning: failed to compile " + f + ": " + e.message); }
      }
    }
    if (existsSync(stylePath)) parts.push(readFileSync(stylePath, "utf-8"));
    if (parts.length) css = parts.join("\n");
  }

  // Load middleware (production rule-DSL parser -- dev/prod parity)
  const mwPath = join(rootDir, "middleware.twm");
  const middlewareRules = existsSync(mwPath) ? await loadMiddlewareRules(mwPath) : [];

  // Scan and register components
  scanComponents(rootDir);
  const compDir = join(rootDir, "components");
  if (existsSync(compDir)) {
    const compFiles = readdirSync(compDir).filter(f => f.endsWith(".tw"));
    if (compFiles.length > 0) console.log("    Components: " + compFiles.map(f => f.replace(/\.tw$/, "")).join(", "));
  }


  // Scan routes
  function findRoutes(dir: string, prefix: string): string[] {
    const routes: string[] = [];
    if (!existsSync(dir)) return routes;
    for (const entry of readdirSync(dir)) {
      const fullPath = join(dir, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        routes.push(...findRoutes(fullPath, prefix + "/" + entry));
      } else if (entry === "page.tw") {
        routes.push((prefix === "" ? "/" : prefix) + "  [page]");
      } else if (entry === "route.twm") {
        routes.push((prefix === "" ? "/" : prefix) + "  [api]");
      }
    }
    return routes;
  }

  const routes = findRoutes(homeDir, "");
  const components = existsSync(compDir) ? readdirSync(compDir).filter(f => f.endsWith(".tw")) : [];
  const libDir = join(rootDir, "lib");
  const libFiles = existsSync(libDir) ? readdirSync(libDir).filter(f => f.endsWith(".ts")) : [];
  const hasConfig = existsSync(join(rootDir, "tw.config.ts"));

  console.log("\n  \x1b[36mtw dev\x1b[0m -- starting development server\n");
  console.log("  Root:  " + rootDir);
  console.log("  Port:  http://" + host + ":" + port + "\n");
  console.log("  Project structure:");
  if (routes.length > 0) {
    console.log("    Pages & APIs:");
    for (const route of routes) console.log("      " + route);
  }
  if (components.length > 0) console.log("    Components: " + components.join(", "));
  if (libFiles.length > 0) console.log("    Lib: " + libFiles.join(", "));
  console.log("    Middleware: " + (middlewareRules.length > 0 ? middlewareRules.length + " rules" : "none"));
  console.log("    Config: " + (hasConfig ? "tw.config.ts" : "none"));
  console.log("");

  // --- Request handler ---------------------------------------------------------

  // --- Client-side npm modules (direct imports in .tw + client.ts) ----------
let devClientBundleSig = "";
let devClientBundleUrl = "";
async function ensureDevClientBundle(rootDir: string, pageSource: string, layoutFiles: string[]): Promise<string> {
  const { collectClientImportsFromSource, findServerOnlyViolations, buildClientChunk, buildPageScope } = await import("./client-bundle");
  const own = collectClientImportsFromSource(pageSource);
  const deps = new Set<string>(own);
  // Layout chain: imports load chunks for every page under it (inheritance).
  for (const lf of layoutFiles) {
    try {
      const ls = readFileSync(lf, "utf-8");
      for (const l of collectClientImportsFromSource(ls)) deps.add(l);
      for (const v of findServerOnlyViolations(ls)) console.error("  [tw] TW1007 (dev): " + lf + " \u2192 server-only import " + v);
    } catch { /* ignore */ }
  }
  for (const v of findServerOnlyViolations(pageSource)) console.error("  [tw] TW1007 (dev): server-only import " + v);
  let tags = "";
  for (const l of deps) {
    try {
      const u = buildClientChunk(rootDir, l, false);
      if (u) tags += '  <script src="/' + u + '"></script>\n';
    } catch { /* ignore */ }
  }
  if (own.length > 0) {
    try {
      const pu = buildPageScope(rootDir, own);
      if (pu) tags += '  <script src="/' + pu + '"></script>\n';
    } catch { /* ignore */ }
  }
  return tags;
}

// --- User middleware.twm execution (same semantics as `tw serve`) ----------
  // Literal path so esbuild bundles it for the Node CLI build. Fallback for
  // other layouts is handled by findCompilerPath-style resolution in serve.
  async function runUserMiddleware(req: Request): Promise<Response | Record<string, string> | null> {
    try {
      const mwPath = join(rootDir, "middleware.twm");
      if (!existsSync(mwPath)) return null;
      const { executeMiddleware, loadTWMModule, shouldMatchMiddleware } = await import("../../../../packages/server/tw/routing/twm-loader.ts");
      const mod = await loadTWMModule(mwPath, rootDir);
      const mwPathname = new URL(req.url).pathname;
      if (!mod.config?.matcher || shouldMatchMiddleware(mod.config.matcher, mwPathname)) {
        const mwResult: any = await executeMiddleware(mwPath, req, rootDir);
        if (mwResult instanceof Response) return mwResult;
        if (mwResult && typeof mwResult === "object" && mwResult.headers && !mwResult.status && !mwResult.json) {
          return mwResult.headers;
        }
      }
    } catch (e: any) {
      console.log("    Middleware error: " + e.message);
    }
    return null;
  }

  // Security headers for dev responses: @tw/security "dev" preset by default
  // (relaxed CSP-free set), overridable via tw.config.ts security.headers.
  let devSecurityHeaders: { apply(res: Response): Response } | null = null;
  try {
    const sec = await import("@tw/security");
    let devSecMode: string = "dev";
    try {
      const cfgFile = join(rootDir, "tw.config.ts");
      if (existsSync(cfgFile)) {
        const { twImportTs } = await import("@tw/shared/tw/node-import");
        const cfgMod: any = await twImportTs(cfgFile);
        devSecMode = (cfgMod.default ?? cfgMod)?.security?.headers ?? "dev";
      }
    } catch { /* default preset */ }
    const mode = devSecMode;
    if (mode === "off") devSecurityHeaders = null;
    else if (mode === "strict") devSecurityHeaders = sec.strictSecurityHeaders();
    else if (mode === "standard") devSecurityHeaders = sec.createSecurityHeaders();
    else devSecurityHeaders = sec.devSecurityHeaders();
  } catch { /* optional */ }

  // tw.config.ts redirects + headers in dev (both forms, like `tw serve`)
  let devRedirects: { from: string; to: string; status?: number }[] = [];
  let devCfgHeaders: { source: string; headers: Record<string, string> }[] = [];
  // rewrites: [{ from, to }] -- rewritten in place, before redirects (`tw serve`).
  let devRewrites: { from: string; to: string }[] = [];
  let devSigCfg: any = undefined;
  // config `source` / `router.apiDir` / `strategies.signals.transport`, read so
  // dev behaves like `tw build` and `tw serve`.
  let devApiDir = "api";
  let devHydrationOff = false;
  let devSignalTransport: "sse" | "ws" | "long-poll" = "sse";
  try {
    const cfgFile = join(rootDir, "tw.config.ts");
    if (existsSync(cfgFile)) {
      const { twImportTs } = await import("@tw/shared/tw/node-import");
      const cfgMod: any = await twImportTs(cfgFile);
      const cfg: any = cfgMod.default ?? cfgMod;
      // source directory (default home/)
      if (typeof cfg?.source === "string" && cfg.source.trim()) homeDir = join(rootDir, cfg.source);
      // router.apiDir -- the API directory (and URL prefix) under the source.
      try {
        const { resolveRouterOptions } = await import("@tw/shared");
        const router = resolveRouterOptions(cfg);
        if (router?.apiDir) devApiDir = router.apiDir;
      } catch { /* keep the api default */ }
      if (cfg?.redirects) {
        devRedirects = Array.isArray(cfg.redirects)
          ? cfg.redirects
          : Object.entries(cfg.redirects).map(([from, to]: any) =>
              typeof to === "string" ? { from, to } : { from, ...to });
      }
      // rewrites: { "/games": "/category/games" } or [{ from, to }]
      if (cfg?.rewrites) {
        devRewrites = Array.isArray(cfg.rewrites)
          ? cfg.rewrites
          : Object.entries(cfg.rewrites).map(([from, to]: any) =>
              typeof to === "string" ? { from, to } : { from, ...to });
      }
      if (cfg?.headers) {
        devCfgHeaders = Array.isArray(cfg.headers)
          ? cfg.headers
          : Object.entries(cfg.headers).map(([source, headers]: any) => ({ source, headers }));
      }
      // `strategies.hydration.mode: "none"` was ignored in dev: the runtime was
      // injected unconditionally, so there was no way to see a page without
      // hydration while building it.
      if (cfg?.strategies?.hydration?.mode === "none") devHydrationOff = true;
      const st = cfg?.strategies?.signals?.transport;
      if (st === "sse" || st === "ws" || st === "long-poll") devSignalTransport = st;
      if (cfg?.signalStream) devSigCfg = cfg.signalStream;
    }
  } catch { /* config optional */ }
  // CLI flags override config, same precedence as `tw build`. Only apply when a
  // strategy flag was actually given -- resolveStrategies() fills defaults, so
  // calling it unconditionally would overwrite the config's transport with sse.
  try {
    const { parseStrategyFlags, resolveStrategies } = await import("@tw/shared");
    const f: any = parseStrategyFlags(process.argv.slice(2));
    if (Object.keys(f).length > 0 && f.signals) {
      const r: any = resolveStrategies({ signals: f.signals } as any);
      if (r?.signals?.transport) devSignalTransport = r.signals.transport;
    }
  } catch { /* flags optional */ }
  const devPathMatch = (pattern: string, pathname: string): boolean =>
    pattern === pathname ||
    (pattern.endsWith("/**") && pathname.startsWith(pattern.slice(0, -2) + "/")) ||
    (pattern.endsWith("/") && pathname.startsWith(pattern)) ||
    (pattern === "/**" && pathname.startsWith("/"));

  async function devFetchInner(req: Request): Promise<Response> {
      const url = new URL(req.url);
      // canonical 308 (same as `tw serve`)
      try {
        let rawPath = url.pathname;
        const decoded = decodeURIComponent(rawPath);
        if (decoded !== rawPath) rawPath = decoded;
        let canonical = rawPath.replace(/\/{2,}/g, "/");
        if (canonical.length > 1 && canonical.endsWith("/")) canonical = canonical.slice(0, -1);
        if (canonical !== rawPath) {
          return new Response(null, { status: 308, headers: { Location: encodeURI(canonical) + url.search } });
        }
      } catch { /* malformed escape: fall through */ }
      const path = url.pathname;
      const time = new Date().toISOString().split("T")[1].split(".")[0];

      // Pick up component changes without a restart
      rescanComponentsIfNeeded(rootDir);

      console.log("  [" + time + "] " + req.method + " " + path);

      // -- 1. Middleware: rule DSL (same evaluation as `tw serve`) ------------
      const session = getSession(req);
      try {
        const { evaluateRules } = await import("../../../../packages/server/tw/routing/twm-rules.ts");
        const mwRes = evaluateRules(middlewareRules, req);
        if (mwRes) {
          console.log("    -> middleware response " + mwRes.status + " for " + path);
          return mwRes;
        }
      } catch (e: any) {
        console.log("    Middleware error: " + e.message);
      }

      // -- 1b. Hydration runtime for interactive pages -------------------------
      if (path === "/__tw_runtime.js") {
        // Source run: apps/cli/tw/commands -> repo root is 4 ups.
        // Bundled CLI (Node): dist -> root is 3 ups.
        const _fu = import.meta.url.replace("file://", "");
        const _srcDir = _fu.substring(0, _fu.lastIndexOf("/"));
        const _bd = (globalThis as any).__TW_BUNDLE_DIR;
        // Bundled (npm) CLI ships the runtime next to tw.mjs as
        // dist/hydration-runtime.js (same resolution as build.ts).
        // Source run keeps the repo-relative path.
        const runtimeCandidates = _bd
          ? [resolve(_bd, "hydration-runtime.js"), resolve(_srcDir, "../../../..", "packages/runtime/tw/client/hydration-runtime.js")]
          : [resolve(_srcDir, "../../../..", "packages/runtime/tw/client/hydration-runtime.js")];
        for (const runtimePath of runtimeCandidates) {
          if (existsSync(runtimePath)) {
            return new Response(readFileSync(runtimePath, "utf-8"), {
              headers: { "Content-Type": "application/javascript; charset=utf-8" },
            });
          }
        }
        return new Response("// runtime not found", { status: 404 });
      }

      // -- 1b2. CSR markup bundle (render csr) --------------------------------
      // Same door as /__tw_runtime.js: no auth change, no bypass.
      if (path.startsWith("/__tw_csr_")) {
        const csrKey = path.slice("/__tw_csr_".length).replace(/\.js$/, "");
        const csrScript = DEV_CSR_FILES.get(csrKey);
        if (csrScript) {
          return new Response(csrScript, {
            headers: { "Content-Type": "application/javascript; charset=utf-8" },
          });
        }
        return new Response("// csr bundle not found", { status: 404 });
      }

      // -- 1c. Client-side npm modules bundle ----------------------------------
      // e-* are build.entryPoints chunks; c-*/p-* are client module chunks.
      if (/^\/js\/(c|p|e|tw-client)-[a-z0-9]+\.js$/.test(path)) {
        const clientBundlePath = join(rootDir, ".tw", path.slice(1));
        if (existsSync(clientBundlePath)) {
          return new Response(readFileSync(clientBundlePath, "utf-8"), {
            headers: { "Content-Type": "application/javascript; charset=utf-8" },
          });
        }
        return new Response("// no client modules", { status: 404 });
      }

      // -- 2. Static: CSS -----------------------------------------------------
      // route stylesheets captured per request (see injectDevCss): served
      // as content-hashed, immutable-cacheable asset files.
      if (path.startsWith("/assets/")) {
        const name = path.slice("/assets/".length);
        const css = DEV_CSS_FILES.get(name);
        if (css) {
          return new Response(css, { headers: { "Content-Type": "text/css", "Cache-Control": "public, max-age=31536000, immutable" } });
        }
      }
      if (path === "/style.css") {
        return new Response(css, { headers: { "Content-Type": "text/css" } });
      }

      // -- 3/4. Static: public/ directory first, then the image placeholder --
      // Real files in public/ (including every .png) win over the placeholder;
      // the 1x1 placeholder is only a fallback for missing images.
      if (existsSync(publicDir)) {
        const publicFile = join(publicDir, path);
        const pubFile = Bun.file(publicFile);
        if (await pubFile.exists()) {
          // `new Response(Bun.file(...))` does not copy the file's type, so every
          // .svg/.css arrived with no Content-Type and the browser showed a
          // broken image.
          // `Bun.file().type` is empty under the Node shim that `tw dev` runs on,
          // so every file came back as application/octet-stream and `nosniff`
          // then stopped the browser from running .js at all. Derive the type
          // from the extension, exactly like the production static handler.
          const _ext = (publicFile.split(".").pop() ?? "").toLowerCase();
          const _type = withCharset((MIME_TYPES as Record<string, string>)[_ext] ?? pubFile.type ?? "application/octet-stream");
          return new Response(pubFile, { headers: { "Content-Type": _type } });
        }
      }

      if (path === "/placeholder.png" || path.endsWith(".png")) {
        return new Response(PLACEHOLDER_PNG, { headers: { "Content-Type": "image/png" } });
      }

      // -- 5. Route resolution ------------------------------------------------
      const routePath = path === "/" ? "" : path;

      // -- 5a. API route (.twm): /<router.apiDir> -> <source>/<router.apiDir>/route.twm
      const devApiPrefix = "/" + devApiDir;
      let resolvedTwm = resolveHomeFile(homeDir, path, ["route.twm"]);
      // Explicit lookup in the configured API directory (router.apiDir) when the
      // generic scan above missed -- keeps a non-default apiDir working.
      if (!resolvedTwm && (path === devApiPrefix || path.startsWith(devApiPrefix + "/"))) {
        resolvedTwm = resolveHomeFile(join(homeDir, devApiDir), "/" + path.slice(devApiPrefix.length), ["route.twm"]);
      }
      const twmFile = resolvedTwm ? resolvedTwm.file : join(homeDir, routePath, "route.twm");
      if (resolvedTwm) {
        try {
          // Parse request body for POST/PUT
          let requestBody: any = {};
          if (req.method === "POST" || req.method === "PUT") {
            const contentType = (req.headers.get("content-type") || "").toLowerCase();
            if (contentType.includes("multipart/form-data")) {
              // Same shape the shared @tw/server loader builds (twm-loader.ts):
              // request.body = { ...fields, multipart: { fields, files } }.
              // Dev used to flatten formData with Object.fromEntries, so a file
              // upload arrived as a File object instead of { filename, data }.
              try {
                const fd = await req.formData();
                const fields: Record<string, string> = {};
                const files: any[] = [];
                for (const [k, v] of (fd as any).entries()) {
                  if (v && typeof v === "object" && typeof (v as any).arrayBuffer === "function") {
                    const data = Buffer.from(await (v as any).arrayBuffer());
                    files.push({ filename: (v as any).name, contentType: (v as any).type, data });
                  } else {
                    fields[k] = String(v);
                  }
                }
                requestBody = { ...fields, multipart: { fields, files } };
              } catch { requestBody = {}; }
            } else if (contentType.includes("application/json")) {
              try { requestBody = await req.json(); } catch {}
            } else {
              try {
                const formData = await req.formData();
                requestBody = Object.fromEntries(formData);
              } catch {}
            }
          }

          const request = {
            method: req.method,
            url: url.href,
            path,
            params: resolvedTwm.params,
            query: Object.fromEntries(url.searchParams),
            headers: Object.fromEntries(req.headers),
            body: requestBody,
            session: session || {},
            ip: req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "127.0.0.1",
          };

          // Execute through the shared @tw/server loader — the same path as
          // `tw serve`: both DSL (`fn get`) and JS (`export function get`,
          // uppercase verbs) forms, async handlers awaited, errors contained.
          const { executeRouteHandler } = await import("@tw/server");
          const result = await executeRouteHandler(twmFile, req.method, request, rootDir);
          const jsonBody = JSON.stringify(result.json);

          // Check if TWM wants to set cookies or redirect
          const responseHeaders: Record<string, string> = {
            "Content-Type": "application/json; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "strict-origin-when-cross-origin",
          };
          // The route's own headers (Set-Cookie, Location, anything custom) must
          // survive -- `tw serve` merges them, so the dev server has to match it.
          if (result.headers && typeof result.headers === "object") {
            for (const [k, v] of Object.entries(result.headers)) responseHeaders[k] = String(v);
          }

          // TWM can return: { status, json, session, redirect, cookie }
          if (result.json._session) {
            const sid = createSession(result.json._session);
            responseHeaders["Set-Cookie"] = `${SESSION_COOKIE}=${sid}; Path=/; HttpOnly; Max-Age=3600`;
            delete result.json._session;
          }
          if (result.json._destroySession) {
            destroySession(req);
            responseHeaders["Set-Cookie"] = `${SESSION_COOKIE}=; Path=/; HttpOnly; Max-Age=0`;
            delete result.json._destroySession;
          }
          if (result.json._redirect) {
            console.log("    -> " + result.status + " Redirect to " + result.json._redirect);
            return new Response(null, {
              status: 302,
              headers: {
                Location: result.json._redirect,
                ...(responseHeaders["Set-Cookie"] ? { "Set-Cookie": responseHeaders["Set-Cookie"] } : {}),
              },
            });
          }

          // TWM can return _render to re-render a page with data (SSR pattern)
          // Like Rails render :new or Django render(request, template, context)
          if (result.json._render) {
            const renderPath = result.json._render;
            const errorMessage = result.json._errorMessage || "";
            delete result.json._render;
            delete result.json._errorMessage;

            const pageRoutePath = renderPath === "/" ? "" : renderPath;
            const pageFile = join(homeDir, pageRoutePath, "page.tw");
            if (existsSync(pageFile)) {
              try {
                const pageSource = readFileSync(pageFile, "utf-8");
                const pageResult = compileSync(pageSource, { filePath: pageFile });
                let pageHtml = pageResult.html;
                pageHtml = pageHtml.replace("</head>", "<style>" + css + "</style>\n</head>");

                // Inject error message into the rendered page
                if (errorMessage) {
                  pageHtml = pageHtml.replace(
                    '<div class="login-box">',
                    '<div class="login-box"><div class="login-error">' + errorMessage + '</div>'
                  );
                }

                console.log("    -> " + result.status + " Rendered " + renderPath + " (" + pageHtml.length + " bytes)");
                const renderHeaders: Record<string, string> = {
                  "Content-Type": "text/html; charset=utf-8",
                };
                if (responseHeaders["Set-Cookie"]) {
                  renderHeaders["Set-Cookie"] = responseHeaders["Set-Cookie"];
                }
                return new Response(pageHtml, { status: result.status, headers: renderHeaders });
              } catch (e: any) {
                console.log("    -> 500 Render Error: " + e.message);
              }
            }
          }

          // html / text bodies bypass the JSON path (and its session/redirect
          // helpers) and are served with their own content type.
          if (result.html !== undefined) {
            console.log("    -> " + result.status + " (" + result.html.length + " bytes HTML)");
            return new Response(result.html, {
              status: result.status,
              headers: { "Content-Type": "text/html; charset=utf-8", ...(result.headers ?? {}) },
            });
          }
          if (result.text !== undefined) {
            console.log("    -> " + result.status + " (" + result.text.length + " bytes text)");
            return new Response(result.text, {
              status: result.status,
              headers: { "Content-Type": "text/plain; charset=utf-8", ...(result.headers ?? {}) },
            });
          }

          console.log("    -> " + result.status + " (" + jsonBody.length + " bytes JSON)");
          return new Response(jsonBody, { status: result.status, headers: responseHeaders });
        } catch (e: any) {
          console.log("    -> 500 API Error: " + e.message);
          return new Response(JSON.stringify({ ok: false, error: e.message }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
      }      // -- 5b. Page route (.tw): /about -> home/about/page.tw (with [param] dirs)
      const resolved = resolveHomeFile(homeDir, path, ["page.tw", "index.tw"]);
      // A dynamic route whose params.twm does not enumerate this value is not a
      // page: `tw serve` answered 404, `tw dev` rendered it, so a URL that is
      // dead in production worked in development.
      if (resolved && (await (async () => {
        try {
          const { isUnenumeratedParam } = await import("@tw/server");
          return await isUnenumeratedParam(resolved.file, resolved.params ?? {}, rootDir);
        } catch { return false; }
      })())) {
        // fall through to the 404 handler below
      } else if (resolved) {
        const twFile = resolved.file;
        try {
          const source = readFileSync(twFile, "utf-8");
          // capture this route's stylesheet chunks (tss/css imports + scoped <style>)
          if (typeof beginCssRouteCapture === "function") beginCssRouteCapture(path);
          // `experimental.serverBlocks` is what makes the parser emit ServerBlock
          // directives at all -- without it collectServerBlocks() below always
          // came back empty and the block never ran in dev.
          const devImports = await (await import("@tw/compiler")).resolvePageImports(source, twFile, rootDir);
          let result = compileSync(source, { filePath: twFile, stateVars: resolved.params, imports: devImports, experimental: { serverBlocks: true } } as any);
          // Dev parity: `tw serve` runs the page's `server { }` blocks before
          // rendering. Dev skipped them, so a throwing block was invisible here
          // and the page rendered without its server data. Run them, and on
          // failure show the dev error page -- that is what the overlay is for.
          try {
            const _c: any = await import("@tw/compiler");
            const blocks = _c.collectServerBlocks((result as any).ast);
            if (blocks.length) {
              // A block that reads params/env or calls an imported helper needs
              // the same context the serve path gives it. Passing only `label`
              // left those names unbound, so the block produced nothing and the
              // failure was silent (the page just rendered empty).
              const _blocks = blocks.filter((b: any) => !b.deferred);
              // Same resolver the build uses -- a page-level import used only by a
              // block has to reach it here too, or dev renders 500 while the
              // build succeeds.
              const { resolveBlockImports } = await import("./server-boundary");
              const _imports = await resolveBlockImports(_c.resolveServerImports, {
                source, blocks: _blocks, pageFile: twFile, dev: true,
              });
              const values = await _c.executeServerBlocks(_blocks, {
                context: { params: resolved.params ?? {}, env: process.env as Record<string, string>, loginPath: devOpts?.loginPath },
                imports: _imports,
                label: twFile,
                referenced: _c.collectReferencedNames(source),
              });
              if (values && Object.keys(values).length) {
                // Same merge as the serve path (render-pipeline.ts): params is
                // also passed as a key, and the values go through
                // encodeServerValues -- codegen expects the encoded form, so raw
                // objects produced an empty loop even once the block had run.
                const merged = {
                  ...(resolved.params ?? {}),
                  params: resolved.params ?? {},
                  ..._c.encodeServerValues(values),
                };
                result = compileSync(source, { filePath: twFile, stateVars: merged, imports: devImports, experimental: { serverBlocks: true } } as any);
              }
            }
          } catch (e: any) {
            // `notFound()` throws ServerNotFound. It is not a failure: the page
            // does not exist, so answer 404 with the same page the 404 handler
            // uses (custom home/not-found.tw if the project has one). The build
            // already treats it this way by skipping the page.
            const _isNotFound = (await import("@tw/compiler") as any).isServerNotFound;
            if (typeof _isNotFound === "function" && _isNotFound(e)) {
              console.log("    -> 404 Not Found (notFound() in server block)");
              return buildNotFound();
            }
            console.log("    -> 500 Error (server block): " + (e?.message ?? e));
            if (devOpts?.overlay === false) {
              return new Response("500 - Server Error\n\n" + (e?.message ?? String(e)),
                { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
            }
            return new Response(devErrorPage({
              title: "Server Error",
              message: e?.message ?? String(e),
              stack: rewriteTempPaths(String(e?.stack ?? "")),
              file: twFile,
            }), { status: 500, headers: { "Content-Type": "text/html; charset=utf-8" } });
          }
          let html = result.html;

          // Apply the FULL layout chain (root first, then section layouts)
          const pageDir = twFile.substring(0, twFile.lastIndexOf("/"));
          const chain: string[] = [];
          {
            let cur = pageDir;
            const homeAbs = resolve(homeDir);
            for (let i = 0; i < 16; i++) {
              const cand = join(cur, "layout.tw");
              if (existsSync(cand)) chain.push(cand);
              if (resolve(cur) === homeAbs) break;
              const parent = resolve(cur, "..");
              if (parent === resolve(cur) || !parent.startsWith(homeAbs)) break;
              cur = parent;
            }
            chain.reverse();
          }
          if (chain.length > 0 && generateWithLayoutChain) {
            const layoutPrograms = chain.map(lp => compileSync(readFileSync(lp, "utf-8"), { filePath: lp }).ast).filter(Boolean);
            if (layoutPrograms.length > 0) {
              html = generateWithLayoutChain(layoutPrograms, result.ast, resolved.params);
              const pageTitle = result.html.match(/<title>([^<]*)<\/title>/);
              if (pageTitle && pageTitle[1] && pageTitle[1] !== "TW Page") {
                html = html.replace(/<title>[^<]*<\/title>/, `<title>${pageTitle[1]}</title>`);
              }
            }
          }

          // end capture; link the route's stylesheet as a hashed /assets/ file
          if (typeof endCssRouteCapture === "function") endCssRouteCapture();
          html = injectDevCss(html, path);

          // Client runtime on every page (SPA); state seed for interactive pages
          if (/data-tw-event|data-tw-i/.test(html)) {
            const seed: Record<string, any> = { ...((result as any).stateSeed ?? {}) };
            for (const [k, v] of Object.entries(resolved.params || {})) seed[k] = v;
            const seedScript = `<script id="__tw_state" type="application/json">${JSON.stringify(seed).replace(/</g, "\\u003c")}</script>`;
            html = html.replace("</body>", "  " + seedScript + "\n</body>");
          }
          let devClientTag = "";
          try {
            const _clockSrc = existsSync(resolved.file) ? readFileSync(resolved.file, "utf-8") : "";
            devClientTag = await ensureDevClientBundle(rootDir, _clockSrc, chain);
          } catch { /* ignore */ }
          // Transitive server-only boundary walk, same as build. In dev it is
          // non-fatal: a violation is logged, never a hard failure.
          try {
            const { devServerOnlyBoundary } = await import("./server-boundary");
            const msgs = await devServerOnlyBoundary(rootDir, [resolved.file, ...chain]);
            for (const m of msgs) console.error("  [tw] TW1007 (dev): " + m);
          } catch { /* boundary walk is best-effort in dev */ }
          // dev.hmr: subscribe to the live-reload channel and refresh on change.
          // dev.fastRefresh: a soft body swap by default; a full reload when off.
          if (devOpts?.hmr) {
            const hHost = devOpts.hmrHost || host;
            const hPort = devOpts.hmrPort || port;
            const soft = devOpts.fastRefresh !== false
              ? `fetch(location.href,{headers:{"x-tw-hmr":"1"}}).then(function(r){return r.text()}).then(function(t){var d=new DOMParser().parseFromString(t,"text/html");document.title=d.title;var b=d.body;Array.prototype.forEach.call(b.querySelectorAll("script"),function(o){var s=document.createElement("script");if(o.src)s.src=o.src;else s.textContent=o.textContent;b.appendChild(s)});document.body.replaceWith(b)}).catch(function(){location.reload()})`
              : `location.reload()`;
            devClientTag += `<script>(function(){try{var es=new EventSource("//${hHost}:${hPort}/__tw_hmr");es.onmessage=function(){${soft}};}catch(e){}})();</script>\n`;
          }
          if (/<\/body>/.test(html)) {
            const runtimeTag = devHydrationOff ? "" : "  <script src=\"/__tw_runtime.js\"></script>\n";
            html = html.replace("</body>", devClientTag + (devOpts?.overlay === false ? "" : CLIENT_OVERLAY_SCRIPT) + runtimeTag + "</body>");
          }

          // Head.tw: home/head.tw is GLOBAL head content for every page;
          // a head.tw sibling of the page is per-route. Production `tw
          // build` injects BOTH -- dev used to inject only the sibling.
          const devGlobalHead = join(homeDir, "head.tw");
          const devHeadSources: string[] = [];
          if (existsSync(devGlobalHead)) devHeadSources.push(devGlobalHead);
          const headTw = join(dirname(resolved.file), "head.tw");
          if (headTw !== devGlobalHead && existsSync(headTw)) devHeadSources.push(headTw);
          for (const devHeadTw of devHeadSources) {
            try {
              const headRes: any = compileSync(readFileSync(devHeadTw, "utf-8"), { filePath: devHeadTw });
              const headBody = headRes.html.match(/<body>([\s\S]*)<\/body>/);
              if (headBody && headBody[1].trim()) {
                // head.tw compiles without transforms: unescape the
                // documented brace escapes here, same as build.
                html = html.replace(
                  "</head>",
                  "  " + headBody[1].trim().replace(/\\([{}])/g, "$1") + "\n</head>",
                );
              }
            } catch (e: any) { console.log("    Warning: head.tw failed: " + e.message); }
          }

          html = html.replace("</head>", "<style>" + css + "</style>\n</head>");

          // Signal Streaming manifest -- `tw build` emits __TW_SIGNALS__ for a
          // `render signalStream` page so the client runtime knows which
          // transport to open; dev did not, so streamed signals never connected
          // in development.
          if (extractRenderMode(source) === "signalStream") {
            const sigs = (result as any).streamedSignals ?? {};
            if (Object.keys(sigs).length > 0) {
              const manifest = JSON.stringify({ v: 1, route: path, transport: devSignalTransport, signals: sigs })
                .replace(/</g, "\\u003c");
              html = html.replace(
                "</body>",
                '  <script id="__TW_SIGNALS__" type="application/json">' + manifest + "</script>\n</body>",
              );
            }
          }

          // render csr: `tw build` ships an empty shell and keeps the markup in
          // __tw_csr_<key>.js. Dev rendered the full page instead, so what you
          // saw here was not what shipped.
          if (extractRenderMode(source) === "csr") {
            const csrKey = csrScriptKey(html);
            const shell = csrifyHtml(html, "/__tw_csr_" + csrKey + ".js");
            DEV_CSR_FILES.set(csrKey, shell.script);
            html = shell.html;
          }

          const errors = result.diagnostics.filter((d: any) => d.severity === "error");
          console.log("    -> 200 OK (" + html.length + " bytes, " + errors.length + " errors)");

          return new Response(html, {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        } catch (e: any) {
          console.log("    -> 500 Error: " + e.message);
          // dev.overlay: a full-page HTML overlay by default; plain text when off.
          if (devOpts?.overlay === false) {
            return new Response("500 - Compile Error\n\n" + e.message,
              { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
          }
          return new Response(devErrorPage({
            title: "Server Error",
            message: e?.message ?? String(e),
            stack: rewriteTempPaths(String(e?.stack ?? "")),
            file: typeof resolved?.file === "string" ? resolved.file : undefined,
          }), { status: 500, headers: { "Content-Type": "text/html; charset=utf-8" } });
        }
      }

      // -- 6. 404 (custom home/not-found.tw if present) ----------------------
      console.log("    -> 404 Not Found");
      return buildNotFound();
    }

    /** The 404 response, so a block calling notFound() gets the same page. */
    function buildNotFound(): Response {
      const nfFile = join(homeDir, "not-found.tw");
      if (existsSync(nfFile)) {
        try {
          const nfSource = readFileSync(nfFile, "utf-8");
          const nfResult = compileSync(nfSource, { filePath: nfFile });
          let nfHtml = nfResult.html;
          const layoutPath = findLayoutDev(homeDir, homeDir);
          if (layoutPath) {
            const layoutSource = readFileSync(layoutPath, "utf-8");
            const layoutResult = compileSync(layoutSource, { filePath: layoutPath });
            if (layoutResult.ast && generateWithLayout) nfHtml = generateWithLayout(layoutResult.ast, nfResult.ast);
          }
          nfHtml = nfHtml.replace("</head>", "<style>" + css + "</style>\n</head>");
          return new Response(nfHtml, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
        } catch { /* fall through */ }
      }
      return new Response(get404(), {
        status: 404,
        headers: { "Content-Type": "text/html" },
      });
    }

  // `tw dev` was Bun-only -- under Node it died at
  // Bun.serve (or, through global-fetch paths, crashed with an undici
  // WebAssembly.instantiate OOM on the first watched-file edit). The
  // SAME handler now serves through node:http when Bun is unavailable,
  // so the Node dev flow works instead of crashing.
  // Live reload channel (dev.hmr). File changes are broadcast to every page
  // that subscribed over SSE; the injected client reloads on receipt.
  const hmrClients = new Set<any>();
  function broadcastReload(file: string) {
    const enc = new TextEncoder();
    const frame = enc.encode(`data: ${JSON.stringify({ file })}\n\n`);
    for (const c of [...hmrClients]) {
      try { c.enqueue(frame); } catch { hmrClients.delete(c); }
    }
  }

  async function devHandle(req: Request): Promise<Response> {
    // Live reload endpoint (dev.hmr). SSE so it works over plain HTTP.
    {
      const u = new URL(req.url);
      if (u.pathname === "/__tw_hmr") {
        if (!devOpts?.hmr) return new Response("HMR disabled", { status: 404 });
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(": connected\n\n"));
            hmrClients.add(controller);
          },
          cancel() { /* client left -- pruned on next broadcast */ },
        });
        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
          },
        });
      }
    }
    // Signal Streaming: `tw dev` had NO /_tw/stream endpoint at all,
    // so `render signalStream` pages were dead in development. Wire the
    // SAME shared handler `tw serve` uses, plus the client-writes POST.
    {
      const u = new URL(req.url);
      if (u.pathname === "/_tw/stream") {
        const { createSignalStream } = await import("../../../../packages/server/tw/routing/signal-stream.ts");
        return createSignalStream(req, u, {
          ...(devSigCfg ? { maxClients: devSigCfg.maxClients, maxHistory: devSigCfg.maxHistory } : {}),
          ...(typeof (devSigCfg as any)?.guard === "function" ? { guard: (devSigCfg as any).guard } : {}),
          // dev only: say why a signal was withheld so a broken guard is visible
          onDeny: (name: string) => console.log("  [tw] signal guard denied: " + name),
        });
      }
      if (u.pathname === "/_tw/signal" && req.method === "POST") {
        const { writeSignalFromClient } = await import("../../../../packages/server/tw/routing/signal-stream.ts");
        return writeSignalFromClient(req, { clientWrites: devSigCfg?.clientWrites });
      }
    }
    // tw.config.ts rewrites: applied BEFORE redirects, matching `tw serve` --
    // the URL is rewritten in place, the browser never sees a redirect. Dev
    // only applied redirects, so every configured rewrite was silently ignored.
    if (devRewrites.length > 0) {
      try {
        const { applyRewrites } = await import("@tw/server");
        const u = new URL(req.url);
        const rewritten = applyRewrites(devRewrites as any, u.pathname);
        if (rewritten !== null && rewritten !== u.pathname) {
          u.pathname = rewritten;
          req = new Request(u.toString(), req);
        }
      } catch { /* rewrites are best-effort */ }
    }
    // tw.config.ts redirects first (same precedence as `tw serve`)
    const reqUrl = new URL(req.url);
    for (const r of devRedirects) {
      if (!r?.from || !r?.to) continue;
      if (devPathMatch(r.from, reqUrl.pathname)) {
        const status = [301, 302, 307, 308].includes(r.status as number) ? r.status : 301;
        let loc = r.to.startsWith("http") ? r.to : new URL(r.to, req.url).toString();
        // Preserve the query string unless the target has its own.
        if (reqUrl.search && !loc.includes("?")) loc += reqUrl.search;
        return new Response(null, { status, headers: { Location: loc } });
      }
    }
    // Real middleware.twm: Response -> intercept; { headers } -> merge
    const mwHeaders = await runUserMiddleware(req);
    if (mwHeaders instanceof Response) return mwHeaders;
    // /_tw/img/* — optimized image variants
    const u = new URL(req.url);
    if (u.pathname === "/_tw/img" || u.pathname.startsWith("/_tw/img/")) {
      const imgRes = await devImageHandler?.handle(req);
      if (imgRes) return imgRes;
    }
    const response = await devFetchInner(req);
    if (mwHeaders && typeof mwHeaders === "object") {
      for (const key of Object.keys(mwHeaders)) {
        try { if (!response.headers.has(key)) response.headers.set(key, mwHeaders[key]); } catch { /* skip */ }
      }
    }
    const u2 = new URL(req.url);
    for (const h of devCfgHeaders) {
      if (h?.source && h?.headers && devPathMatch(h.source, u2.pathname)) {
        for (const key of Object.keys(h.headers)) {
          // single-line values only (strip CR/LF)
          try { if (!response.headers.has(key)) response.headers.set(key, String(h.headers[key]).replace(/[\r\n]/g, "")); } catch { /* skip */ }
        }
      }
    }
    if (devSecurityHeaders) {
      try { return devSecurityHeaders.apply(response); } catch { /* keep response */ }
    }
    return response;
  }

  // Plugins (docs/plugins.md): load from plugins/ per tw.config.ts and fire the
  // dev lifecycle hooks. A broken plugin never breaks the dev server.
  let devPlugins: any = null;
  const runDevHook = async (name: string, ctx: any = {}): Promise<void> => {
    if (!devPlugins) return;
    try { await devPlugins.runHook?.(name, ctx); } catch { /* isolated */ }
  };
  const cfgPath = join(rootDir, "tw.config.ts");
  // The module cache keeps the first copy of a plugin, so an edit only shows
  // up when the import is busted -- one counter per reload.
  let pluginBust = 0;
  const loadDevPlugins = async (bust: number): Promise<void> => {
    try {
      const { loadPlugins } = await import("@tw/plugins");
      let cfg: any = undefined;
      if (existsSync(cfgPath)) {
        const { twImportTs } = await import("@tw/shared/tw/node-import");
        const cfgMod: any = await twImportTs(cfgPath, bust);
        cfg = cfgMod.default ?? cfgMod;
      }
      devPlugins = await loadPlugins(rootDir, cfg, undefined, { bust });
    } catch (e: any) {
      if (e?.name === "PluginDependencyError") {
        console.error("\n  \x1b[31m\u2717 " + e.message + "\x1b[0m\n");
        process.exit(1);
      }
    }
  };
  await loadDevPlugins(pluginBust);

  if (typeof Bun !== "undefined" && typeof (Bun as any).serve === "function") {
    // dev.https: serve over TLS when enabled and both files resolve.
    let devTls: any = {};
    if (devOpts?.https && devOpts.httpsCert && devOpts.httpsKey) {
      try {
        devTls = { tls: { cert: readFileSync(devOpts.httpsCert, "utf-8"), key: readFileSync(devOpts.httpsKey, "utf-8") } };
      } catch (e: any) { console.log("  [tw] dev.https: could not read cert/key -- " + (e?.message ?? e)); }
    }
    Bun.serve({ port, hostname: host, fetch: devHandle, ...devTls });
    // dev.hmrHost / dev.hmrPort: a dedicated live-reload channel on its own
    // address when configured away from the main dev server.
    const hHost = devOpts?.hmrHost || host;
    const hPort = devOpts?.hmrPort || port;
    if (devOpts?.hmr && (hHost !== host || hPort !== port)) {
      try {
        Bun.serve({ port: hPort, hostname: hHost, fetch: (req: Request) => devHandle(req) });
        console.log(`  HMR channel: http://${hHost}:${hPort}/__tw_hmr`);
      } catch { /* fall back to the main dev server */ }
    }
  } else {
    const { createServer } = await import("node:http");
    const srv = createServer(async (nreq: any, nres: any) => {
      try {
        const hostHdr = String(nreq.headers.host ?? `${host}:${port}`);
        const chunks: Buffer[] = [];
        for await (const c of nreq) chunks.push(Buffer.from(c as Buffer));
        const raw = (nreq.method === "GET" || nreq.method === "HEAD") ? undefined : Buffer.concat(chunks);
        const request = new Request(`http://${hostHdr}${nreq.url}`, {
          method: nreq.method,
          headers: nreq.headers as any,
          body: raw && raw.length > 0 ? raw : undefined,
        });
        const resp = await devHandle(request);
        const out = Buffer.from(await resp.arrayBuffer());
        const headers: Record<string, string> = {};
        resp.headers.forEach((v: any, k: any) => { headers[k] = v; });
        nres.writeHead(resp.status, headers);
        nres.end(out);
      } catch (e: any) {
        nres.writeHead(500, { "Content-Type": "text/plain" });
        nres.end("Internal dev server error: " + (e?.message ?? e));
      }
    });
    // A busy port used to surface as an unhandled `error` event and a raw
    // stack trace. Bind first, then say what to do about it.
    await new Promise<void>((resolve, reject) => {
      const onError = (e: any) => reject(e);
      srv.once("error", onError);
      srv.listen(port, host, () => { srv.removeListener("error", onError); resolve(); });
    }).catch((e: any) => {
      const msg = String(e?.message ?? e);
      if (/EADDRINUSE|address already in use/i.test(msg)) {
        console.error(`\n  Port ${port} is busy -- try another: tw dev --port ${port + 1}\n`);
        process.exit(1);
      }
      throw e;
    });
    console.log("  [tw] runtime: node (Bun not found — using node:http)");
  }

  // Watcher feedback `tw dev` recompiles fresh on every
  // request, but the developer got NO signal that a change was picked up
  // (and no watcher existed at all). Best-effort log line on file changes.
  try {
    const { watch } = await import("node:fs");
    const seen = new Set<string>();
    // dev.watchIgnore replaces the built-in ignore list; dev.watchPaths
    // restricts the watcher to those prefixes when set.
    const ignoreList: string[] = devOpts?.watchIgnore ?? ["node_modules", ".tw", "dist", ".git"];
    const watchGlobs: string[] = devOpts?.watchPaths ?? [];
    const prefixes = watchGlobs
      .map((g) => g.replace(/\/\*\*.*$/, "").replace(/\/\*$/, "").replace(/\*.*$/, ""))
      .filter(Boolean);
    watch(rootDir, { recursive: true }, (_t: any, f: any) => {
      const name = String(f);
      const parts = name.split("/");
      if (ignoreList.some((ig) => parts.includes(ig))) return;
      if (prefixes.length > 0 && !prefixes.some((p) => name === p || name.startsWith(p + "/"))) return;
      if (seen.has(name)) return;
      seen.add(name);
      const t: any = setTimeout(() => seen.delete(name), 400);
      if (typeof t?.unref === "function") t.unref();
      // A plugin or config edit: re-import it so the next request sees it.
      if (name.startsWith("plugins/") || name === "tw.config.ts") {
        pluginBust++;
        void loadDevPlugins(pluginBust);
      }
      if (devOpts?.hmr) {
        broadcastReload(name);
        console.log(`  [tw] ${name} changed -- reloading`);
      } else {
        console.log(`  [tw] ${name} changed -- reload the browser`);
      }
      void runDevHook("hmr:update", { file: name, rootDir });
    });
  } catch { /* watching is best-effort feedback only */ }

  await runDevHook("server:start", { port, host, rootDir });
  const stop = () => { void runDevHook("server:stop", { port, host, rootDir }).then(() => process.exit(0)); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  console.log("  Server running! Open http://" + host + ":" + port + " in your browser.");
  console.log("  Press Ctrl+C to stop.\n");

  // dev.openBrowser: open the default browser once the server is up.
  if (devOpts?.openBrowser) {
    try {
      const url = `${devOpts?.https ? "https" : "http"}://${host}:${port}`;
      const { spawn } = await import("node:child_process");
      const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
      const argv = process.platform === "win32" ? ["/c", "start", "", url] : [url];
      spawn(cmd, argv, { stdio: "ignore", detached: true }).unref();
    } catch { /* best effort */ }
  }
}
