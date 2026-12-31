/**
 * Render Pipeline -- End-to-end: file read -> compileSync -> wrap in layouts -> HTML response.
 *
 * This connects the file-based routing system to the compiler and produces
 * a complete HTML document ready to serve.
 *
 * Flow:
 *   1. Scan home/ directory -> build route tree
 *   2. Match incoming URL to a route node
 *   3. Resolve layout chain (root -> leaf)
 *   4. Read page.tw file -> compileSync() -> { html, css, js }
 *   5. Read each layout.tw in chain -> compileSync() -> { html }
 *   6. Wrap page HTML inside layouts (outermost first)
 *   7. If loading.twm exists, inject as a suspense boundary (markup only)
 *   8. If error.twm exists, inject as an error boundary (markup only)
 *   9. If head.twm exists, inject into <head>
 *  10. Assemble full HTML document with <head>, <style>, <body>, <script>
 *  11. Return Response with proper Content-Type and status
 *
 * .tw files go through compileSync() (full pipeline -- HTML + CSS + JS)
 * .twm files go through compileSync() but only HTML is used (no JS, no CSS)
 *
 * @module server/routing/render-pipeline
 */

import { readFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { compileSync, registerComponentTemplate, collectServerBlocks, encodeServerValues, executeServerBlocks, resolveServerImports, isServerRedirect, isServerNotFound, createServerFetch, wrapJsonErrors, SERVER_FETCH_BUILD_ID, extractVary, varyQuery, canonicalVaryQuery, parsePageCache, collectReferencedNames, secretEnvValues, type CompileResult, pageImportsSync, preloadPageImports } from "@tw/compiler";
import { maskSourceStringsAndComments, sha256, extractCacheDirective, resolveCache, readCacheProfilesSync, type ResolvedCache } from "@tw/shared";
import { executeRouteHandler } from "./twm-loader";
import type {
  RouteNode,
  RouteFile,
  RouteMatchResult,
  RouteRenderResult,
  CompiledFileEntry,
  RenderPipelineOptions,
} from "@tw/shared";
import { scanRouteTree, matchRoute } from "./scanner";
import { resolveLayoutChain, findGlobalError, findRootError, findRootNotFound, findNearestNotFound, collectParallelPages, clearRenderModeCache } from "./layout-chain";
import { getSignalHub } from "./signal-stream";
import { join } from "../../../sdk/tw/helpers";
import { loadTWMModule } from "../index";
import { shouldMatchMiddleware } from "./twm-loader";
import { executeMiddleware } from "../index";

/**
 * RenderPipeline -- the main class that handles end-to-end rendering.
 *
 * @example
 * const pipeline = new RenderPipeline({
 *   rootDir: process.cwd(),
 *   homeDir: join(process.cwd(), "home"),
 *   enableCache: true,
 * });
 *
 * const result = pipeline.render("/blog/hello-world");
 * // result.html -> complete HTML document
 */
/** Cache-profile resolution (docs/cache-tags.md): tw.config.ts
 * cache.profiles, loaded once per rootDir. User profiles override the
 * built-ins inside resolveCache(). */
let __profilesCache: { rootDir: string; profiles: Record<string, any> } | null = null;
function getCacheProfiles(rootDir: string): Record<string, any> {
  if (__profilesCache && __profilesCache.rootDir === rootDir) return __profilesCache.profiles;
  let profiles: Record<string, any> = {};
  try {
    profiles = readCacheProfilesSync(rootDir);
  } catch { /* defaults only */ }
  __profilesCache = { rootDir, profiles };
  return profiles;
}

export class RenderPipeline {
  /**
   * A dynamic route with a sibling `params.twm` is an enumerated route: the
   * static build only writes the generated slugs, so a static host 404s an
   * unknown one. The server matched `[slug]` for anything and rendered the
   * page's fallback branch with status 200, so search engines indexed those as
   * real pages. Return true when the requested params are not in `generate()`.
   */
  /** Delegates to the shared helper so dev and serve cannot disagree. */
  private async isUnenumeratedParam(pageFile: string, params: Record<string, string>): Promise<boolean> {
    const { isUnenumeratedParam } = await import("./twm-loader");
    return isUnenumeratedParam(pageFile, params, this.rootDir);
  }

  private rootDir: string;
  private homeDir: string;
  private enableCache: boolean;
  private cacheTTL: number;
  /** ISR: paths currently re-rendering in the background (stampede guard). */
  private pendingRefresh = new Set<string>();
  private dev: boolean;
  /** server.blocks (from config): on by default. */
  private serverBlocksFlag: boolean;
  /** server.loginPath (default "/login") for requireUser(). */
  private loginPath: string;
  /** server.fetchTimeoutMs / fetchCacheMaxBytes / cacheInDev (config threading). */
  private fetchTimeoutMs?: number;
  private fetchCacheMaxBytes?: number;
  private cacheInDev?: boolean;
  private pageCacheMaxEntries?: number;
  /** True when any middleware rule can match a route (F-0d). */
  private middlewareActive = false;
  private maxPayloadBytes = 128 * 1024;
  private routeTree: RouteNode | null = null;
  private compiledCache: Map<string, CompiledFileEntry> = new Map();
  /**
   * Memoised route-file sources. The extract* helpers each re-read the same
   * file, and `extractRenderMode` alone runs three times per render -- so one
   * render used to hit the disk ~6 times. Cleared by rebuild(); not used in
   * dev, where an edit must be picked up immediately.
   */
  private sourceCache: Map<string, string> = new Map();
  /**
   * Render cache (docs/cache-tags.md). Entry fields:
   *   expiresAt -- legacy compat: fresh-until timestamp (same as freshUntil)
   *   freshUntil -- age < freshUntil -> HIT (zero work)
   *   expireAt -- freshUntil <= age < expireAt -> STALE + background
   *               refresh; age >= expireAt -> dropped (blocking MISS)
   *   cache -- resolved cache config (null for plain TTL entries); its
   *   `tag` is the single source of truth for revalidateTag() -- the tag
   *   "index" is derived by scanning entries (<= 100), which is the
   *   documented lazy rebuild (design 6.3).
   */
  private renderCache: Map<string, {
    result: RouteRenderResult;
    expiresAt: number;
    freshUntil?: number;
    expireAt?: number;
    cache?: ResolvedCache | null;
    createdAt?: number;
    pathname?: string;
  }> = new Map();

  /** strategies.hydration.mode -- decides whether client JS ships at all. */
  private hydrationMode: "auto" | "full" | "islands" | "none";

  constructor(opts: RenderPipelineOptions) {
    this.rootDir = opts.rootDir;
    this.homeDir = opts.homeDir;
    this.enableCache = opts.enableCache ?? true;
    this.cacheTTL = opts.cacheTTL ?? 60000;
    this.dev = opts.dev ?? false;
    this.serverBlocksFlag = (opts as any).serverBlocks ?? true;
    this.loginPath = (opts as any).loginPath ?? "/login";
    this.fetchTimeoutMs = (opts as any).fetchTimeoutMs;
    this.fetchCacheMaxBytes = (opts as any).fetchCacheMaxBytes;
    this.cacheInDev = (opts as any).cacheInDev;
    this.pageCacheMaxEntries = (opts as any).pageCacheMaxEntries;
    this.middlewareActive = (opts as any).middlewareActive === true;
    if (typeof (opts as any).maxPayloadBytes === "number") this.maxPayloadBytes = (opts as any).maxPayloadBytes;
    this.hydrationMode = opts.hydrationMode ?? "auto";
  }

  /**
   * Scan the home directory and build the route tree.
   * Call this once at startup or when files change (HMR).
   */
  rebuild(): void {
    this.routeTree = scanRouteTree({
      homeDir: this.homeDir,
      rootDir: this.rootDir,
    });
    this.compiledCache.clear();
    this.renderCache.clear();
    this.sourceCache.clear();
    clearRenderModeCache();
  }

  /** Read a route file, memoised outside dev. See `sourceCache`. */
  private readSource(file: RouteFile): string {
    const key = file.absolutePath;
    if (this.dev) return readFileSync(key, "utf-8");
    const hit = this.sourceCache.get(key);
    if (hit !== undefined) return hit;
    const src = readFileSync(key, "utf-8");
    this.sourceCache.set(key, src);
    return src;
  }

  /**
   * Get the route tree (builds it if needed).
   */
  getRouteTree(): RouteNode | null {
    if (!this.routeTree) this.rebuild();
    return this.routeTree;
  }

  /**
   * Render a URL path to a complete HTML response.
   *
   * @param pathname -- URL path like "/blog/hello-world"
   * @param stateVars -- Optional state variables for SSR
   * @returns RouteRenderResult with complete HTML
   */
  async renderWithServerBlocks(pathname: string, request: Request): Promise<RouteRenderResult> {
    if (!this.serverBlocksFlag) {
      // Server blocks are off, but a page's imports still have to be resolved
      // before the synchronous compile.
      const t0 = this.getRouteTree();
      const m0 = t0 ? matchRoute(t0, pathname) : null;
      const c0: any = m0 ? resolveLayoutChain(m0) : null;
      const pf0: string | undefined = c0?.page?.absolutePath;
      if (pf0) {
        await preloadPageImports(
          [pf0, ...(c0?.layouts ?? []).map((l: any) => l?.absolutePath)].filter(Boolean),
          this.rootDir,
        );
      }
      return this.render(pathname);
    }
    const tree = this.getRouteTree();
    const match = tree ? matchRoute(tree, pathname) : null;
    const ctx: any = match ? resolveLayoutChain(match) : null;
    const pageFile: string | undefined = ctx?.page?.absolutePath;
    if (!pageFile) return this.render(pathname);
    // Import resolution is async; compileFile is not. Preload for this chain.
    await preloadPageImports(
      [pageFile, ...(ctx?.layouts ?? []).map((l: any) => l?.absolutePath)].filter(Boolean),
      this.rootDir,
    );

    // Enumerated dynamic route: a slug that `params.twm` never generated is a
    // 404, not a 200 rendering the page's fallback branch.
    try {
      if (await this.isUnenumeratedParam(pageFile, (match as any)?.params ?? {})) {
        (this as any).__forceNotFound = true;
        try { return this.render(pathname); } finally { (this as any).__forceNotFound = false; }
      }
    } catch { /* fall through and render as before */ }

    let blocks: any[] = [];
    let src = "";
    try {
      src = this.readSource(ctx.page);
      const { parseWithDetails } = await import("@tw/compiler");
      const program = parseWithDetails(src, { filePath: pageFile, cache: false, serverBlocks: true } as any).program;
      blocks = collectServerBlocks(program);
    } catch {
      return this.render(pathname);
    }
    if (!blocks.length) return this.render(pathname);

    let url: URL;
    try { url = new URL(request.url); } catch { url = new URL("http://localhost" + pathname); }
    const query: Record<string, string> = {};
    for (const [k, v] of url.searchParams) query[k] = v;
    const headers: Record<string, string> = {};
    try { (request.headers as any)?.forEach?.((v: string, k: string) => { headers[k] = v; }); } catch { /* no headers */ }
    const cookies: Record<string, string> = {};
    for (const part of (headers["cookie"] ?? "").split(";")) {
      const eq = part.indexOf("=");
      if (eq > 0) cookies[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
    }

    // --- Cached page: server block + page { cache { } } -----------------
    const pageCache = parsePageCache(src);
    if (pageCache && /cache\s*\{/.test(src)) {
      const vary = extractVary(src);
      const vq = varyQuery(query, vary);
      const nav = (this as any).navRequest ? "nav" : "";
      const cacheKey = sha256(`${pathname}:${canonicalVaryQuery(vq)}:${JSON.stringify(match!.params ?? {})}:${nav}:${SERVER_FETCH_BUILD_ID}`);
      const now = Date.now();
      const hit = this.renderCache.get(cacheKey);
      if (hit && now < (hit.freshUntil ?? 0)) {
        // True LRU: a HIT refreshes recency.
        this.renderCache.delete(cacheKey);
        this.renderCache.set(cacheKey, hit);
        // HIT: per-request headers are generated fresh -- never replayed.
        return { ...hit.result, fromCache: true, durationMs: 0, headers: this.cachedPageHeaders({ "Content-Type": "text/html; charset=utf-8" }, hit, now, "HIT"), serverBlocks: true } as RouteRenderResult;
      }
      const cachedContext = { params: match!.params ?? {}, query: vq, env: (process.env as Record<string, string>) ?? {}, loginPath: this.loginPath };
      const imports: Record<string, unknown> = {};
      for (const b of blocks) Object.assign(imports, await resolveServerImports(b, pageFile, { dev: this.dev }));
      const sfetch = createServerFetch({
        buildId: SERVER_FETCH_BUILD_ID, timeoutMs: this.fetchTimeoutMs, maxBytes: this.fetchCacheMaxBytes,
        cacheEnabled: this.dev ? !!this.cacheInDev : true, log: this.dev ? (l: string) => console.log(l) : undefined,
      });
      const fetchShim = (u: any, i?: any) => sfetch(u, i).then(wrapJsonErrors);
      try {
        // The context trap: only params + vary query + env. headers/cookies/
        // getSession/requireUser are throwing stand-ins (a runtime guarantee).
        // A cached entry is one HTML for every request, so a deferred block
        // never runs here (TW119 rejects the combination at build); excluding it
        // keeps a per-request value out of the cached HTML.
        const values = await executeServerBlocks(blocks.filter((b: any) => !b.deferred), {
          context: cachedContext, imports, fetch: fetchShim,
          omit: ["headers", "cookies"], omitRuntime: ["getSession", "requireUser"],
          trapCode: "TW111", label: pageFile,
          referenced: collectReferencedNames(src), maxPayloadBytes: this.maxPayloadBytes, secrets: secretEnvValues(process.env),
        });
        const merged = { ...(match!.params ?? {}), params: match!.params ?? {}, ...encodeServerValues(values) };
        (this as any).__bypassCompileCache = true;
        let result: RouteRenderResult;
        try { result = this.render(pathname, merged as any, { bypassCache: true }); }
        finally { (this as any).__bypassCompileCache = false; }
        // Store ONLY safe parts -- never Set-Cookie / per-request headers.
        const safeHeaders: Record<string, string> = {};
        for (const h of ["content-type", "content-language"]) {
          const v = (result.headers ?? {})[h] ?? (result.headers ?? {})[h[0].toUpperCase() + h.slice(1)];
          if (v) safeHeaders[h] = v;
        }
        const entry: any = {
          result: { html: result.html, css: result.css, js: result.js, status: result.status, headers: safeHeaders },
          freshUntil: now + pageCache.revalidate * 1000,
          expireAt: now + pageCache.expire * 1000,
          cache: pageCache, createdAt: now, pathname,
        };
        const maxEntries = this.pageCacheMaxEntries ?? 500;
        // Max entry size 1 MB (skip + log when larger).
        if (result.html && result.html.length > 1_000_000) {
          console.log(`[tw] cached page ${pathname}: body over 1MB, not cached`);
        } else {
          while (this.renderCache.size >= maxEntries) {
            const oldest = this.renderCache.keys().next().value as string | undefined;
            if (oldest === undefined) break;
            this.renderCache.delete(oldest);
          }
          this.renderCache.set(cacheKey, entry);
        }
        return { ...result, headers: this.cachedPageHeaders(safeHeaders, entry, now, "MISS"), serverBlocks: true } as RouteRenderResult;
      } catch (err: any) {
        if (isServerRedirect(err)) {
          return { html: "", css: "", js: "", status: 302, headers: { Location: err.target, "Cache-Control": "private, no-store" }, fromCache: false, durationMs: 0, serverBlocks: true } as RouteRenderResult;
        }
        if (isServerNotFound(err)) {
          // A 404 MAY be cached -- store it under the same key.
          const nf: RouteRenderResult = { html: "<!DOCTYPE html><html><head><title>Not Found</title></head><body><h1>404 Not Found</h1></body></html>", css: "", js: "", status: 404, headers: { "Content-Type": "text/html; charset=utf-8" }, fromCache: false, durationMs: 0, serverBlocks: true };
          const entry: any = { result: { html: nf.html, css: "", js: "", status: 404, headers: { "content-type": "text/html; charset=utf-8" } }, freshUntil: now + pageCache.revalidate * 1000, expireAt: now + pageCache.expire * 1000, cache: pageCache, createdAt: now, pathname };
          this.renderCache.set(cacheKey, entry);
          return { ...nf, headers: this.stampCacheHeaders({ "Content-Type": "text/html; charset=utf-8" }, entry, now, "MISS") } as RouteRenderResult;
        }
        // trap / throw / timeout -> 500, never cached.
        console.error(`[tw] cached page block failed for ${pageFile}: ${err?.message ?? err}`);
        return { html: "<!DOCTYPE html><html><head><title>Server Error</title></head><body><h1>Internal Server Error</h1></body></html>", css: "", js: "", status: 500, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" }, fromCache: false, durationMs: 0, serverBlocks: true } as RouteRenderResult;
      }
    }

    const context = { params: match!.params ?? {}, query, headers, cookies, env: (process.env as Record<string, string>) ?? {}, session: (request as any).session ?? null, loginPath: this.loginPath };

    try {
      const imports: Record<string, unknown> = {};
      for (const b of blocks) Object.assign(imports, await resolveServerImports(b, pageFile, { dev: this.dev }));
      // serverFetch: request-scoped dedupe; the cache is bypassed in dev unless
      // server.cacheInDev. Non-2xx stays a normal Response; .json() is typed.
      const sfetch = createServerFetch({
        buildId: SERVER_FETCH_BUILD_ID,
        timeoutMs: this.fetchTimeoutMs,
        maxBytes: this.fetchCacheMaxBytes,
        cacheEnabled: this.dev ? !!this.cacheInDev : true,
        log: this.dev ? (l: string) => console.log(l) : undefined,
      });
      const fetchShim = (u: any, i?: any) => sfetch(u, i).then(wrapJsonErrors);
      // `server:defer { }` blocks run after the response has begun, not as part
      // of the render scope -- split them out and hand back a thunk the server
      // runs once the shell is on the wire.
      const inlineBlocks = blocks.filter((b: any) => !b.deferred);
      const deferredBlocks = blocks.filter((b: any) => b.deferred);
      const execOpts = { context, imports, fetch: fetchShim, referenced: collectReferencedNames(src), maxPayloadBytes: this.maxPayloadBytes, secrets: secretEnvValues(process.env) };
      const values = inlineBlocks.length ? await executeServerBlocks(inlineBlocks, execOpts) : {};
      // A deferred name renders as a marker element the client fills once the
      // seed arrives, so the markup can read it without the shell waiting on the
      // block. Private-use delimiters survive HTML escaping and never collide.
      const deferNames = deferredBlocks.flatMap((b: any) => b.declaredNames);
      const deferMarkers: Record<string, string> = {};
      for (const n of deferNames) deferMarkers[n] = `\uE000tw-defer:${n}\uE001`;
      const merged = { ...(match!.params ?? {}), params: match!.params ?? {}, ...encodeServerValues(values), ...deferMarkers };
      // Bypass BOTH caches: per-request data would grow them without bound.
      (this as any).__bypassCompileCache = true;
      let result: RouteRenderResult;
      try { result = this.render(pathname, merged as any, { bypassCache: true }); }
      finally { (this as any).__bypassCompileCache = false; }
      if (deferNames.length && result.html) {
        result = { ...result, html: result.html.replace(/\uE000tw-defer:([A-Za-z0-9_$]+)\uE001/g, '<tw-defer data-tw-defer="$1"></tw-defer>') };
      }
      const outHeaders = { ...(result.headers ?? {}), "Cache-Control": "private, no-store" } as Record<string, string>;
      delete outHeaders["x-tw-cache-age"];
      const deferred = deferredBlocks.length
        ? async () => {
            // A deferred block sees the inline block's values (seeded scope) but
            // only its own declared names reach the client seed.
            const all = await executeServerBlocks(deferredBlocks, { ...execOpts, scope: values, referenced: new Set(deferNames) });
            const out: Record<string, unknown> = {};
            for (const n of deferNames) if (n in all) out[n] = (all as any)[n];
            return encodeServerValues(out);
          }
        : undefined;
      return { ...result, headers: outHeaders, serverBlocks: true, ...(deferred ? { deferred } : {}) } as RouteRenderResult;
    } catch (err: any) {
      // redirect()/notFound() are typed, branded exceptions the runner recognises
      // even through Promise.all. Both are private and never cached.
      if (isServerRedirect(err)) {
        return {
          html: "", css: "", js: "", status: 302,
          headers: { Location: err.target, "Cache-Control": "private, no-store" },
          fromCache: false, durationMs: 0, serverBlocks: true,
        } as RouteRenderResult;
      }
      if (isServerNotFound(err)) {
        let html = "<!DOCTYPE html><html><head><title>Not Found</title></head><body><h1>404 Not Found</h1></body></html>";
        const rootNotFound = findRootNotFound(tree!);
        if (rootNotFound) {
          try {
            const compiled = this.compileFile(rootNotFound);
            let nf = String(compiled.html || "");
            const nfm = nf.match(/<body[^>]*>([\s\S]*)<\/body>/i);
            nf = (nfm ? nfm[1] : nf).replace(/<\/?html[^>]*>/gi, "").replace(/<\/?body[^>]*>/gi, "");
            html = this.assembleHTML(nf, compiled.css, "", "Not Found");
          } catch { /* keep the generic 404 */ }
        }
        return {
          html, css: "", js: "", status: 404,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
          fromCache: false, durationMs: 0, serverBlocks: true,
        } as RouteRenderResult;
      }
      // Detail stays in the server log; the body is generic.
      console.error(`[tw] server block failed for ${pageFile}: ${err?.message ?? err}`);
      // A render failure is exactly what error.tw is for. It used to be
      // compiled (its CSS was even collected) but never emitted, because the
      // boundary step only ran after a SUCCESSFUL render -- so a failed render
      // always got the generic 500 below.
      try {
        const errFile = (ctx as any).error ?? findRootError(tree!);
        if (errFile) {
          const compiled = this.compileFile(errFile);
          let eh = String(compiled.html || "");
          const em = eh.match(/<body[^>]*>([\s\S]*)<\/body>/i);
          eh = (em ? em[1] : eh).replace(/<\/?html[^>]*>/gi, "").replace(/<\/?body[^>]*>/gi, "");
          return {
            html: this.assembleHTML(eh, compiled.css, "", "Error"),
            css: "", js: "", status: 500,
            headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
            fromCache: false, durationMs: 0, serverBlocks: true,
          } as RouteRenderResult;
        }
      } catch { /* fall through to the generic 500 */ }
      return {
        html: "<!DOCTYPE html><html><head><title>Server Error</title></head><body><h1>Internal Server Error</h1></body></html>",
        css: "",
        js: "",
        status: 500,
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
        fromCache: false,
        durationMs: 0,
        serverBlocks: true,
      } as RouteRenderResult;
    }
  }

  render(pathname: string, stateVars?: Record<string, string>, opts?: { bypassCache?: boolean; __refresh?: boolean }): RouteRenderResult {
    const bypassCache = opts?.bypassCache === true;
    // Internal: this call IS the background SWR refresh, so it must fall
    // through to a real render (and re-write the cache) instead of serving
    // the stale entry again.
    const isRefresh = opts?.__refresh === true;
    // Unicode routes: the request pathname arrives percent-encoded (browsers
    // always encode non-ASCII); the route tree stores decoded segments.
    // Decode each segment so Hindi/emoji route folders match.
    pathname = pathname.split("/").map(seg => {
      try { return decodeURIComponent(seg); } catch { return seg; }
    }).join("/");
    const startTime = performance.now();

    // Check render cache
    // SPA navigations render `(.)page.tw` interceptors -- a different result
      // than a direct visit, so the nav flag must be part of the cache key.
      const cacheKey = sha256(`${pathname}:${JSON.stringify(stateVars ?? {})}:${(this as any).navRequest ? "nav" : ""}`);
    if (this.enableCache && !bypassCache) {
      const cached = this.renderCache.get(cacheKey);
      const now = Date.now();
      // Freshness windows (docs/cache-tags.md). Plain TTL entries (no
      // cache directive) only set expiresAt -> HIT then miss, as in the legacy shape.
      const freshUntil = cached ? (cached.freshUntil ?? cached.expiresAt) : 0;
      const expireAt = cached ? (cached.expireAt ?? freshUntil) : 0;
      if (cached && now < freshUntil) {
        return {
          ...cached.result,
          fromCache: true,
          durationMs: 0,
          headers: this.stampCacheHeaders(cached.result.headers, cached, now, "HIT"),
        };
      }
      // Stale-while-revalidate: serve the stale entry immediately and
      // re-render in the background -- never blocking a visitor. An entry
      // past expireAt is dropped and the request falls through to a
      // blocking MISS render.
      if (cached && now < expireAt && (cached as any).swr && !isRefresh) {
        // Serve the stale entry to EVERY concurrent request; kick off exactly
        // one background refresh. Previously a request that arrived while a
        // refresh was already pending fell through to a blocking MISS render,
        // so a burst of concurrent requests all re-rendered (thundering herd).
        // The refresh call itself is flagged (__refresh) so it does NOT take
        // this branch and instead re-renders for real.
        if (!this.pendingRefresh.has(cacheKey)) {
          this.pendingRefresh.add(cacheKey);
          void Promise.resolve().then(() => {
            try { this.render(pathname, stateVars, { __refresh: true }); } catch { /* background */ }
            finally { this.pendingRefresh.delete(cacheKey); }
          });
        }
        return {
          ...cached.result,
          fromCache: true,
          stale: true,
          durationMs: 0,
          headers: this.stampCacheHeaders(cached.result.headers, cached, now, "STALE"),
        };
      }
      if (cached && now >= expireAt) this.renderCache.delete(cacheKey);
    }

    const tree = this.getRouteTree();
    if (!tree) {
      return this.renderError("home/ directory not found", 500, startTime);
    }

    // Match the route. `render()` is synchronous, so the enumerated-param check
    // happens in the async caller (renderWithServerBlocks) and sets this flag.
    const match = (this as any).__forceNotFound ? null : matchRoute(tree, pathname);
    if (!match) {
      // Try root not-found.twm
      const rootNotFound = findNearestNotFound(tree, pathname.split("/").filter(Boolean));
      if (rootNotFound) {
        const compiled = this.compileFile(rootNotFound);
        // not-found.tw compiles to a full document; keep only its body
        // content so it does not nest a second <html> inside the
        // assembled 404 page.
        let nf = String(compiled.html || "");
        const nfm = nf.match(/<body[^>]*>([\s\S]*)<\/body>/i);
        nf = (nfm ? nfm[1] : nf).replace(/<\/?html[^>]*>/gi, "").replace(/<\/?body[^>]*>/gi, "");
        const html = this.assembleHTML(nf, compiled.css, "", "Not Found");
        const result: RouteRenderResult = {
          html,
          css: compiled.css,
          js: "",
          status: 404,
          headers: { "Content-Type": "text/html; charset=utf-8" },
          fromCache: false,
          durationMs: performance.now() - startTime,
        };
        return result;
      }
      return this.renderError(`Route not found: ${pathname}`, 404, startTime);
    }

    // Resolve the full context (layouts, loading, error, etc.)
    const ctx = resolveLayoutChain(match);

    // Intercepting routes (docs/intercepting-routes.md): an SPA navigation
    // (the client runtime's link fetch sends X-TW-Navigate: 1) renders the
    // `(.)page.tw` interceptor instead of the full page -- the modal case.
    // Direct visits keep the full page.
    if ((this as any).navRequest && match.node) {
      const interceptor = match.node.files.find(f => (f as any).type === "intercept-page");
      if (interceptor) (ctx as any).page = interceptor;
    }

    // If no page file found, check if it's a route.twm (API endpoint)
    if (!ctx.page) {
      const routeFile = ctx.node.files.find(f => f.type === "route");
      if (routeFile) {
        // API route -- execute the .twm module handlers
        // The TWM loader extracts GET/POST/etc functions and calls them
        return {
          html: '{"error":"API routes require async execution. Use executeRouteHandler() from twm-loader."}',
          css: "",
          js: "",
          status: 200,
          headers: { "Content-Type": "application/json" },
          fromCache: false,
          durationMs: performance.now() - startTime,
          routeFile: routeFile.absolutePath,
        } as RouteRenderResult;
      }
      return this.renderError(`No page file found for: ${pathname}`, 404, startTime);
    }

    try {
      // Compile the page (.tw -- full pipeline). Merge route params (e.g.
      // {slug} from /blog/[slug]) into the state so interpolations resolve.
      // Params are exposed BOTH flat ({slug}) and as an object ({params.slug}).
      const pageState: Record<string, any> = { ...(stateVars ?? {}), ...(match.params ?? {}), params: match.params ?? {} };
      // Request-time vars (route params, caller stateVars) win over
      // compile-time state defaults -- snapshot the keys BEFORE compiling.
      const requestVarKeys = new Set(Object.keys({ ...(stateVars ?? {}), ...(match.params ?? {}) }));
      // setSignal() updates the SignalHub and live SSE
      // clients, but a FRESH visitor's SSR render used the state-block
      // defaults -- the updated value only arrived after the stream
      // connected (and never for non-streaming visits). Seed the hub's
      // latest values into the page state BEFORE compiling so the
      // initial render reflects server-side signal updates; the keys
      // join requestVarKeys so the stateSeed re-apply below cannot
      // clobber them back to the defaults.
      try {
        const hub = getSignalHub();
        const snap = hub.snapshot();
        if (snap && snap.snapshot && typeof snap.snapshot === "object") {
          for (const [k, v] of Object.entries(snap.snapshot)) {
            pageState[k] = v;
            requestVarKeys.add(k);
          }
        }
      } catch { /* hub unavailable -- state-block defaults are fine */ }
      const pageCompiled = this.compileFile(ctx.page, pageState);
      // State-block defaults (state { count = 0 }) must seed __tw_state on
      // SSR pages exactly like the static build does (result.stateSeed) --
      // without them every handler referencing a state var throws
      // "x is not defined" and interpolation spans render empty.
      // NOTE: compileFile(stateVars=pageState) MUTATES pageState -- the
      // compiler writes raw declaration STRINGS into it (ctx.stateVars =
      // stateVars; decl.value is always a string), so `count = 0` would
      // become "0" and `count = count + 1` would do string concatenation.
      // Re-apply the PARSED values from stateSeed afterwards, keeping
      // request-time vars untouched.
      {
        const seed: Record<string, any> = (pageCompiled as any).stateSeed;
        if (seed && typeof seed === "object") {
          for (const [k, v] of Object.entries(seed)) {
            if (!requestVarKeys.has(k)) pageState[k] = v;
          }
        }
      }

      // Start with the page HTML
      let bodyHTML = pageCompiled.html;
      let allCSS = pageCompiled.css;

      // Parallel routes (docs/parallel-routes.md): @slot folders beside the
      // matched page render their trees into the matching capitalized
      // component usage (`Stats { }` for @stats). Without this the raw
      // <Stats> element ships empty.
      // Collect the slot bodies here, but substitute them AFTER the layouts are
      // applied: the placeholder lives in the layout, so replacing into the
      // page HTML (as this used to) never matched anything.
      const parallelSlots: Array<{ comp: string; body: string }> = [];
      try {
        const parentNode = (match as any)?.node as any;
        if (parentNode && Array.isArray(parentNode.children)) {
          const parallelPages = collectParallelPages(parentNode, pathname.split("/").filter(Boolean), 0);
          for (const [slotName, slotFile] of parallelPages) {
            const slotCompiled = this.compileFile(slotFile as any);
            let slotBody = String(slotCompiled.html || "");
            const sbm = slotBody.match(/<body[^>]*>([\s\S]*)<\/body>/i);
            if (sbm) slotBody = sbm[1];
            slotBody = slotBody.replace(/<\/?html[^>]*>/gi, "").replace(/<\/?body[^>]*>/gi, "");
            parallelSlots.push({ comp: slotName.charAt(0).toUpperCase() + slotName.slice(1), body: slotBody });
            if (slotCompiled.css) allCSS = slotCompiled.css + "\n" + allCSS;
          }
        }
      } catch { /* parallel slots are optional */ }
      let allJS = pageCompiled.js;

      // Compile and apply layouts (.tw -- full pipeline, root -> leaf = outermost first)
      // We wrap from innermost (leaf) to outermost (root)
      for (let i = ctx.layouts.length - 1; i >= 0; i--) {
        const layoutCompiled = this.compileFile(ctx.layouts[i], stateVars);
        allCSS = layoutCompiled.css + "\n" + allCSS;
        allJS = layoutCompiled.js + "\n" + allJS;
        // Wrap page HTML inside layout via slot replacement
        bodyHTML = this.wrapInLayout(layoutCompiled.html, bodyHTML);
      }

      // Apply templates (.tw -- re-render on navigation)
      for (let i = ctx.templates.length - 1; i >= 0; i--) {
        const templateCompiled = this.compileFile(ctx.templates[i], stateVars);
        allCSS = templateCompiled.css + "\n" + allCSS;
        allJS = templateCompiled.js + "\n" + allJS;
        bodyHTML = this.wrapInLayout(templateCompiled.html, bodyHTML);
      }

      // Fill the named slots now that the layout chain is applied.
      for (const { comp, body } of parallelSlots) {
        const slotRe = new RegExp(`<${comp}(\\s[^>]*)?>([\\s\\S]*?)<\\/${comp}>|<${comp}(\\s[^>]*)?/>`, "gi");
        bodyHTML = bodyHTML.replace(slotRe, body);
        // The compiler rewrites a tag it cannot resolve into a comment; a
        // `@name` folder beside the route IS the resolution, so fill that too.
        bodyHTML = bodyHTML.replace(new RegExp(`<!--\\s*TW: unknown component '${comp}'[\\s\\S]*?-->`, "gi"), body);
      }

      let layoutTitle: string | undefined;
      const liftedParts: string[] = [];
      {
        // a layout.tw title template with the
        // {page.title} marker used to be ignored -- the LAST head in the
        // composition (the page's own plain title) always won. Collect
        // every title, then prefer the template one.
        const collectedTitles: string[] = [];
        for (const headMatch of bodyHTML.matchAll(/<head(?:\s[^>]*)?>([\s\S]*?)<\/head\s*>/gi)) {
          const headInner = headMatch[1];
          const tMatch = headInner.match(/<title>([^<]*)<\/title>/i);
          // The lifted title comes from COMPILED html, so it is already
          // HTML-escaped; assembleHTML escapes again -- decode it first
          // (this double-escaped quotes in titles).
          if (tMatch) collectedTitles.push(tMatch[1].trim()
            .replace(/&(amp|lt|gt|quot);/g, (m, k) => k === "amp" ? String.fromCharCode(38) : k === "lt" ? String.fromCharCode(60) : k === "gt" ? String.fromCharCode(62) : String.fromCharCode(34)));
          else collectedTitles.push("");
          const kids = headInner
            .replace(/<title>[^<]*<\/title>/gi, "")
            .replace(/<meta[^>]+charset[^>]*>/gi, "")
            .replace(/<meta[^>]+viewport[^>]*>/gi, "")
            // assembleHTML stamps its own generator meta -- lifting the
            // page's copy produced a duplicate tag on every SSR page.
            .replace(/<meta[^>]+generator[^>]*>/gi, "")
            .trim();
          if (kids) liftedParts.push(kids);
        }
        bodyHTML = bodyHTML.replace(/<head(?:\s[^>]*)?>[\s\S]*?<\/head\s*>/gi, "");
        // pick: the layout title template (sentinel) first, else innermost
        const templateTitle = collectedTitles.find((t) => t.includes("__TW_PAGETITLE__"));
        layoutTitle = templateTitle ?? collectedTitles.filter(Boolean).pop();
        bodyHTML = bodyHTML.replace(/<\/?(?:html|body)[^>]*>/gi, "");
        // Layout/page composition can stack multiple document shells;
        // every stray <!DOCTYPE> must go -- only the outermost document
        // (assembleHTML) may carry one.
        bodyHTML = bodyHTML.replace(/<!DOCTYPE[^>]*>/gi, "");
      }
      const liftedHead = liftedParts.join("\n");

      // Wrap in error boundary if error.twm exists (markup only -- no JS).
      // only SSR/stream pages can fail AT RUNTIME --
      // prebuilt static pages shipped an empty wrapper on every response
      // for nothing.
      const liveRenderMode = this.extractRenderMode(ctx.page);
      if (ctx.error && (liveRenderMode === "ssr" || liveRenderMode === "stream")) {
        const errorCompiled = this.compileFile(ctx.error);
        allCSS = errorCompiled.css + "\n" + allCSS;
        bodyHTML = `<div data-error-boundary>${bodyHTML}</div>`;
      }

      // Wrap in loading boundary if loading.twm exists (markup only).
      // loading.tw compiles to a FULL document -- embed only its body
      // content, or a nested <!DOCTYPE html>/<html>/<body> lands inside
      // the page body.
      // the loading skeleton used to be inlined into
      // EVERY SSR response even for pages with no async boundaries at all.
      // Only pages that actually carry Suspense/PPR markers need it.
      const needsSkeleton =
        bodyHTML.includes("data-tw-suspense") || bodyHTML.includes("data-tw-ppr");
      if (ctx.loading && needsSkeleton) {
        const loadingCompiled = this.compileFile(ctx.loading);
        allCSS = loadingCompiled.css + "\n" + allCSS;
        let lh = String(loadingCompiled.html || "");
        const lm = lh.match(/<body[^>]*>([\s\S]*)<\/body>/i);
        lh = (lm ? lm[1] : lh).replace(/<\/?html[^>]*>/gi, "").replace(/<\/?body[^>]*>/gi, "");
        bodyHTML = `<div data-loading-boundary data-loading-style="display:none" style="display:none">${lh}</div>\n${bodyHTML}`;
      }

      const pageTitle = this.extractTitle(ctx.page) || "TW Page";
      let title = pageTitle;
      if (layoutTitle !== undefined) {
        title = layoutTitle
          .replace(/__TW_PAGETITLE__/g, pageTitle)
          .replace(/\{\s*page\.title\s*\}/g, pageTitle);
        if (!title.trim()) title = pageTitle;
      }

      // Metadata API: frontmatter description/keywords/og_* -> <meta> tags
      const metaTags = this.buildMetaTags(ctx.page);

      // Head injection (docs/project-tree.md): home/head.tw is GLOBAL head
      // content; a head.tw sibling of the page is per-route SEO. Both are
      // compiled and appended into <head> (global first).
      let headExtra = "";
      try {
        const headCandidates: string[] = [];
        const globalHead = join(this.rootDir, "home", "head.tw");
        if (existsSync(globalHead)) headCandidates.push(globalHead);
        const siblingHead = join(dirname(ctx.page.absolutePath), "head.tw");
        if (siblingHead !== globalHead && existsSync(siblingHead)) headCandidates.push(siblingHead);
        for (const hp of headCandidates) {
          const headCompiled = this.compileFile({ absolutePath: hp, type: "head" } as any);
          const m = headCompiled.html.match(/<body>([\s\S]*)<\/body>/);
          // head.tw compiles without transforms: unescape the documented
          // brace escapes here, same as the build path.
          if (m && m[1].trim()) headExtra += m[1].trim().replace(/\\([{}])/g, "$1") + "\n";
        }
        if (liftedHead) headExtra += liftedHead + "\n";
      } catch { /* head.tw is optional */ }

      // Assemble the full HTML document
      let fullHTML = this.assembleHTML(bodyHTML, allCSS, allJS, title, metaTags + headExtra);

      // Client runtime + state seed (matches the static build output):
      // without these an SSR page ships ZERO scripts -- no SPA navigation,
      // no hydration, no events. (Interceptors, RouterLink, bindings all
      // depend on this.)
      // Zero-JS static SSR only interactive pages
      // (markers, signals, suspense) or client-rendered modes get the
      // runtime + state seed; plain SSR pages ship 0 bytes of JS.
      const pageRenderMode = this.extractRenderMode(ctx.page);
      const autoNeedsRuntime = /data-tw-event|data-tw-i|__TW_SIGNALS__|data-tw-suspense|data-tw-ppr/.test(fullHTML)
        || pageRenderMode === "csr" || pageRenderMode === "stream"
        || pageRenderMode === "ppr" || pageRenderMode === "signalStream";
      // strategies.hydration.mode overrides the per-page decision:
      //   none    -> never ship client JS (a pure-HTML site)
      //   islands -> only pages carrying explicit island markers
      //   full    -> hydrate whenever the page is interactive at all
      //   auto    -> the per-page heuristic above (default)
      let needsClientRuntime = autoNeedsRuntime;
      if (this.hydrationMode === "none") needsClientRuntime = false;
      else if (this.hydrationMode === "islands") {
        // `data-tw-i` marks an interpolation, not an island -- an island is a
        // `render island` page or an explicit data-tw-island element.
        needsClientRuntime = pageRenderMode === "island" || /data-tw-island/.test(fullHTML);
      } else if (this.hydrationMode === "full") {
        needsClientRuntime = autoNeedsRuntime || /data-tw-s=|data-tw-state/.test(fullHTML);
      }
      if (needsClientRuntime && !/__tw_runtime\.js/.test(fullHTML)) {
        let stateSeed = "{}";
        try { stateSeed = JSON.stringify(pageState ?? {}); } catch { /* ignore */ }
        fullHTML = fullHTML.replace(
          "</body>",
          `  <script id="__tw_state" type="application/json">${stateSeed}</script>\n  <script defer src="/__tw_runtime.js"></script>\n</body>`
        );
      }

      const result: RouteRenderResult = {
        html: fullHTML,
        css: allCSS,
        js: allJS,
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
        fromCache: false,
        durationMs: performance.now() - startTime,
        renderMode: this.extractRenderMode(ctx.page),
      } as any;

      // Cache the result. ISR/cache directive (docs/cache-tags.md): a
      // page's resolved cache config overrides the global cacheTTL for
      // this entry and enables stale-while-revalidate.
      const pageCache = this.extractCacheConfig(ctx.page);
      if (this.enableCache && !bypassCache) {
        if (this.renderCache.size >= 100) {
          const oldest = this.renderCache.keys().next().value;
          if (oldest) this.renderCache.delete(oldest);
        }
        const freshMs = pageCache ? pageCache.revalidate * 1000 : this.cacheTTL;
        const expireMs = pageCache ? pageCache.expire * 1000 : this.cacheTTL;
        this.renderCache.set(cacheKey, {
          result,
          expiresAt: Date.now() + freshMs,
          freshUntil: Date.now() + freshMs,
          expireAt: Date.now() + expireMs,
          swr: !!pageCache,
          cache: pageCache,
          createdAt: Date.now(),
          pathname,
        } as any);
      }

      return { ...result, headers: this.stampCacheHeaders(result.headers, this.renderCache.get(cacheKey), Date.now(), "MISS") };
    } catch (err) {
      // Try global-error.twm
      const globalError = findGlobalError(tree);
      if (globalError) {
        const compiled = this.compileFile(globalError);
        const html = this.assembleHTML(compiled.html, compiled.css, "", "Error");
        return {
          html,
          css: compiled.css,
          js: "",
          status: 500,
          headers: { "Content-Type": "text/html; charset=utf-8" },
          fromCache: false,
          durationMs: performance.now() - startTime,
        };
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      return this.renderError(errMsg, 500, startTime);
    }
  }

  /**
   * Compile a single .tw or .twm file, using cache when possible.
   * .tw files go through full compileSync (HTML + CSS + JS)
   * .twm files go through compileSync but we only use HTML (no JS needed for markup)
   */
  private __compsRegistered = false;

  /**
   * SSR/serve compiles must expand `components/*.tw` exactly like the build
   * does (docs/syntax-components.md: "Components are expanded at compile
   * time" -- true for static pages, and required for SSR pages too).
   * Without this, `<Header>` on an SSR page ships as a raw empty tag.
   */
  private ensureComponentsRegistered(): void {
    if (this.__compsRegistered) return;
    this.__compsRegistered = true;
    try {
      const { readdirSync } = require("node:fs") as typeof import("node:fs");
      const { join } = require("node:path") as typeof import("node:path");
      const dir = join(this.rootDir, "components");
      if (!require("node:fs").existsSync(dir)) return;
      for (const f of readdirSync(dir).filter(f => f.endsWith(".tw"))) {
        try {
          const src = require("node:fs").readFileSync(join(dir, f), "utf-8");
          const r: any = compileSync(src, { filePath: join(dir, f), transforms: false, optimize: false, diagnostics: false });
          if (r.ast) registerComponentTemplate(f.replace(/\.tw$/, ""), r.ast);
        } catch { /* skip broken component -- diagnostics cover it in build */ }
      }
    } catch { /* components dir optional */ }
  }

  private compileFile(file: RouteFile, stateVars?: Record<string, string>): CompileResult {
    this.ensureComponentsRegistered();
    // Cache key MUST include stateVars: dynamic routes like /blog/[slug]
    // compile the same file with different param values.
    const cacheKey = file.absolutePath + ":" + JSON.stringify(stateVars ?? {});
    const cached = this.compiledCache.get(cacheKey);
    if (cached && !this.dev && !(this as any).__bypassCompileCache) {
      return {
        ast: {} as CompileResult["ast"],
        html: cached.html,
        css: cached.css,
        js: cached.js,
        hasVdom: false,
        hasInteractivity: cached.hasInteractivity,
        diagnostics: [],
        metadata: {
          parseTime: 0,
          codegenTime: 0,
          totalTime: 0,
          fromCache: true,
          nodeCount: 0,
        },
      };
    }

    if (!existsSync(file.absolutePath)) {
      throw new Error(`Route file not found: ${file.absolutePath}`);
    }

    const source = this.readSource(file);
    // {page.title} in a layout/template title is an
    // interpolation of a var that does not exist at layout-compile time, so
    // it compiled to EMPTY and the layout title template was lost. Swap it
    // for a sentinel that survives compilation; the pipeline substitutes
    // the real page title at assembly time.
    const srcWithSentinel = source.replace(/\{\s*page\.title\s*\}/g, "__TW_PAGETITLE__");
    const result = compileSync(srcWithSentinel, {
      filePath: file.absolutePath,
      optimize: true,
      diagnostics: false,
      transforms: true,
      stateVars,
      imports: pageImportsSync(file.absolutePath),
      serverBlocks: true,
    });

    // For .twm files (route, middleware), JS is used for server-side execution
    // For .tw files, everything goes through the full pipeline
    const isServerModule = file.extension === ".twm";
    if (!(this as any).__bypassCompileCache) this.compiledCache.set(cacheKey, {
      html: result.html,
      css: isServerModule ? "" : result.css,
      js: isServerModule ? "" : result.js,
      hasInteractivity: isServerModule ? false : result.hasInteractivity,
      isMarkupOnly: isServerModule,
      compiledAt: Date.now(),
    });

    return {
      ...result,
      css: isServerModule ? "" : result.css,
      js: isServerModule ? "" : result.js,
    };
  }

  /**
   * Wrap inner HTML inside a layout.
   * Replaces slot { }, <slot/>, {{children}}, {{slot}} with inner content.
   * If no slot found, appends inner content after layout's body.
   */
  private wrapInLayout(layoutHTML: string, innerHTML: string): string {
    // Try various slot patterns:
    // 1. slot { }  -- TW syntax
    // 2. <slot />
    // 3. <slot></slot>
    // 4. {{children}}
    // 5. {{slot}}

    const patterns = [
      /<!-- tw:slot:[\w-]+ -->[\s\S]*?<!-- \/tw:slot:[\w-]+ -->/,
      /slot\s*\{\s*\}/,
      /<slot\s*\/>/i,
      /<slot\s*><\/slot>/i,
      /\{\{children\}\}/,
      /\{\{slot\}\}/,
    ];

    for (const pattern of patterns) {
      if (pattern.test(layoutHTML)) {
        return layoutHTML.replace(pattern, innerHTML);
      }
    }

    // No slot found -- try to inject before closing </body> tag
    if (/<\/body>/i.test(layoutHTML)) {
      return layoutHTML.replace(/<\/body>/i, `${innerHTML}</body>`);
    }

    // Fallback: append inner HTML
    return layoutHTML + "\n" + innerHTML;
  }

  /**
   * On-demand ISR invalidation (docs/isr.md): drop cached renders for a
   * path so the next request re-renders. Exact match, or prefix matching
   * with { prefix: true } (e.g. revalidatePath("/blog", { prefix: true })
   * drops every /blog/... entry). Returns the number of dropped entries.
   */
  revalidatePath(pathname: string, opts?: { prefix?: boolean }): number {
    let dropped = 0;
    const want = pathname.startsWith("/") ? pathname : "/" + pathname;
    for (const [key, entry] of this.renderCache) {
      const p = (entry as any).pathname;
      if (p === undefined) continue;
      const hit = opts?.prefix
        ? (p === want || p.startsWith(want.endsWith("/") ? want : want + "/"))
        : p === want;
      if (hit) {
        this.renderCache.delete(key);
        dropped++;
      }
    }
    return dropped;
  }

  /**
   * Extract page title from the page config in source.
   * Looks for: page { title "..."; }
   */
  private extractTitle(file: RouteFile): string | null {
    try {
      const source = this.readSource(file);
      // Mask strings + comments: the words `title "x"` inside a quoted
      // example must not fake a page title. Match on the masked source,
      // read the value from the ORIGINAL by position (same length).
      const masked = maskSourceStringsAndComments(source);
 // (root cause): the mask strips the QUOTES too,
      // so the old `title\s+"` regex could never match -- extractTitle
      // ALWAYS returned null and layout title templates silently died.
      // Match on `title` + whitespace (masked), then read the quoted value
      // from the ORIGINAL source by position (same length).
      const m = masked.match(/page\s*\{[^}]*title\s/);
      if (!m || m.index === undefined) return null;
      const start = m.index + m[0].length;
      if (source[start] !== '"') return null;
      const end = source.indexOf('"', start + 1);
      if (end === -1 || end === start + 1) return null;
      return source.slice(start + 1, end).replace(/\\([{}"])/g, "$1");
    } catch {
      return null;
    }
  }

  /**
   * ISR (docs/isr.md): extract `revalidate N` (seconds) from the page
   * frontmatter. `revalidate 60` -> the render cache entry lives 60s and is
   * then served stale while a background render refreshes it.
   */
  /** Page frontmatter render mode (static|ssr|island|edge|csr|stream|ppr). */
  private extractRenderMode(file: RouteFile): string {
    try {
      const src = this.readSource(file);
      // Mask strings + comments: example text must not flip the mode.
      const m = /render\s+(static|ssr|island|edge|csr|stream|ppr)\b/.exec(
        maskSourceStringsAndComments(src),
      );
      return m ? m[1] : "static";
    } catch {
      return "static";
    }
  }

  /**
   * Cache tags (docs/cache-tags.md): expire every render-cache entry
   * whose `cache { tag "..." }` family matches. The next request for those
   * routes renders fresh (MISS). Entries are the single source of truth;
   * scanning them is the derived tag index (rebuilt by construction).
   * Returns the number of dropped entries.
   */
  revalidateTag(tag: string): number {
    let dropped = 0;
    for (const [key, entry] of this.renderCache) {
      const c = (entry as any).cache as ResolvedCache | null | undefined;
      if (c && c.tag === tag) {
        this.renderCache.delete(key);
        dropped++;
      }
    }
    return dropped;
  }

  /**
   * Cache headers on every cacheable response (docs/cache-tags.md):
   *   x-tw-cache: HIT | STALE | MISS (existing contract, unchanged)
   *   x-tw-cache-age: seconds since the entry was rendered (observation)
   *   Cache-Control: public, max-age=<stale>, stale-while-revalidate=...
   *     only when `stale > 0` -- the client-side hint. The server
   *     render-cache never reads `stale`.
   */
  /**
   * Cache headers for a cached page. When any middleware rule can match the
   * route, a downstream shared cache must not serve it: emit
   * `private, max-age=0, must-revalidate` (the origin cache still works).
   */
  private cachedPageHeaders(headers: Record<string, string> | undefined, entry: any, now: number, verdict: "HIT" | "STALE" | "MISS"): Record<string, string> {
    const out = this.stampCacheHeaders(headers, entry, now, verdict);
    if (this.middlewareActive) out["Cache-Control"] = "private, max-age=0, must-revalidate";
    return out;
  }

  private stampCacheHeaders(
    headers: Record<string, string> | undefined,
    entry: { cache?: ResolvedCache | null; createdAt?: number } | null | undefined,
    now: number,
    verdict: "HIT" | "STALE" | "MISS",
  ): Record<string, string> {
    // x-tw-cache leaked internal cache state on
    // every HTML response. Debug-only now (TW_DEBUG_CACHE=1 or config
    // server.debugHeaders: true).
    const out: Record<string, string> = { ...(headers ?? {}) };
    if (process.env.TW_DEBUG_CACHE || process.env.NODE_ENV === "test") out["x-tw-cache"] = verdict;
    const c = entry?.cache;
    if (c) {
      const ageSec = entry?.createdAt ? Math.max(0, Math.floor((now - entry.createdAt) / 1000)) : 0;
      out["x-tw-cache-age"] = String(ageSec);
      if (c.stale > 0) {
        const swr = Number.isFinite(c.expire) ? ", stale-while-revalidate=" + Math.max(0, c.expire - c.stale) : "";
        out["Cache-Control"] = "public, max-age=" + c.stale + swr;
      }
    }
    return out;
  }

  private extractRevalidate(file: RouteFile): number | null {
    try {
      const source = this.readSource(file);
      // Mask strings + comments: `revalidate 60` shown as example text
      // must not fake an ISR window on the serve path.
      const m = maskSourceStringsAndComments(source).match(/page\s*\{[^}]*revalidate\s+(\d+)/);
      if (m) {
        const n = Number(m[1]);
        return Number.isFinite(n) && n > 0 ? n : null;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Cache config (docs/cache-tags.md): resolve a page's `cache { }`
   * directive against tw.config.ts cache.profiles, falling back to the
   * legacy `revalidate N` ISR form. The legacy form desugars to
   * { revalidate: N, stale: 0, expire: Infinity } -- the exact legacy
   * behavior (fresh for N seconds, then stale-while-revalidate forever).
   */
  private extractCacheConfig(file: RouteFile): ResolvedCache | null {
    try {
      const source = this.readSource(file);
      const meta = extractCacheDirective(source);
      if (meta) {
        try {
          return resolveCache(meta, getCacheProfiles(this.rootDir));
        } catch (e) {
          // TW092 (unknown profile): fail safe -- serve the page uncached.
          console.error("[tw] " + (e as Error).message + " (" + file.absolutePath + ")");
          return null;
        }
      }
      const legacy = this.extractRevalidate(file);
      if (legacy != null) {
        return { revalidate: legacy, stale: 0, expire: Infinity };
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Metadata API (docs/metadata.md): description / keywords / og_title /
   * og_description / og_image in the page frontmatter become <meta> tags --
   * automatic SEO without writing head.tw by hand.
   */
  private buildMetaTags(file: RouteFile): string {
    try {
      const source = this.readSource(file);
      // Mask strings + comments, then cut the frontmatter body from
      // the ORIGINAL by position: a `page {` shown inside a quoted
      // example must not hijack the meta tags, but the real body's
      // own quoted values must survive.
      const masked = maskSourceStringsAndComments(source);
      const fm = masked.match(/page\s*\{/);
      if (!fm || fm.index === undefined) return "";
      const bodyStart = fm.index + fm[0].length;
      const bodyEnd = masked.indexOf("}", bodyStart);
      if (bodyEnd === -1) return "";
      const body = source.slice(bodyStart, bodyEnd);
      const AMP = String.fromCharCode(38);
      const esc = (v: string) => v
        .split(AMP).join(AMP + "amp;")
        .split(String.fromCharCode(34)).join(AMP + "quot;")
        .split("<").join(AMP + "lt;");
      const pick = (key: string): string | null => {
        const i = body.indexOf(key + ' "');
        if (i === -1) return null;
        const rest = body.slice(i + key.length + 2);
        // escape-aware closing-quote scan (see build.ts pick): a value
        // with an escaped quote must not truncate at it.
        let end = -1;
        for (let j = 0; j < rest.length; j++) {
          if (rest[j] === "\\") { j++; continue; }
          if (rest[j] === '"') { end = j; break; }
        }
        if (end === -1) return null;
        // brace + quote escapes; HTML escaping stays with esc() below.
        return rest.slice(0, end).replace(/\\([{}"])/g, "$1");
      };
      let tags = "";
      const description = pick("description");
      // description is emitted by the head builder (codegen/html.ts) -- not here.
      const keywords = pick("keywords");
      if (keywords) tags += `    <meta name="keywords" content="${esc(keywords)}">\n`;
      const ogTitle = pick("og_title");
      const ogDescription = pick("og_description");
      const ogImage = pick("og_image");
      if (ogTitle || ogDescription || ogImage) {
        if (ogTitle) tags += `    <meta property="og:title" content="${esc(ogTitle)}">\n`;
        if (ogDescription) tags += `    <meta property="og:description" content="${esc(ogDescription)}">\n`;
        if (ogImage) tags += `    <meta property="og:image" content="${esc(ogImage)}">\n`;
        tags += `    <meta property="og:type" content="website">\n`;
        tags += `    <meta name="twitter:card" content="${ogImage ? "summary_large_image" : "summary"}">\n`;
      }
      return tags;
    } catch {
      return "";
    }
  }

  /**
   * Assemble the complete HTML document.
   */
  private assembleHTML(bodyHTML: string, css: string, js: string, title: string, headExtra?: string): string {
    const styleTag = css.trim() ? `<style>\n${css}\n</style>` : "";
    const scriptTag = js.trim() ? `<script type="module">\n${js}\n</script>` : "";
    const devScript = this.dev ? '<script type="module" src="/__tw_hmr"></script>' : "";
    const headContent = headExtra ? headExtra : "";

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${this.escapeHTML(title)}</title>
  ${headContent}
  ${styleTag}
</head>
<body>
${bodyHTML}
${scriptTag}
${devScript}
</body>
</html>`;
  }

  private escapeHTML(s: string): string {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  private renderError(message: string, status: number, startTime: number): RouteRenderResult {
    // The project convention (docs/commands-reference.md): error.tw is the
    // user's error page. 5xx render errors use it before the built-in page;
    // the error message itself never leaks to the client (log only).
    if (status >= 500) {
      try {
        const tree = this.getRouteTree();
        const errFile = tree ? findRootError(tree) : null;
        if (errFile) {
          const compiled = this.compileFile(errFile, {});
          let eh = String(compiled.html || "");
          const em = eh.match(/<body[^>]*>([\s\S]*)<\/body>/i);
          eh = (em ? em[1] : eh).replace(/<\/?html[^>]*>/gi, "").replace(/<\/?body[^>]*>/gi, "").replace(/<!DOCTYPE[^>]*>/gi, "");
          const html = this.assembleHTML(eh, compiled.css, "", `Error ${status}`);
          console.error(`[render] ${status}: ${message}`);
          return {
            html,
            css: compiled.css,
            js: "",
            status,
            renderMode: "ssr",
            durationMs: performance.now() - startTime,
          } as unknown as RouteRenderResult;
        }
      } catch { /* fall back to the built-in error page */ }
    }
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Error ${status}</title>
  <style>
    body { font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0d1117; }
    .error-card { background: #161b22; padding: 2rem; border-radius: 8px; border: 1px solid #30363d; max-width: 500px; }
    .error-code { font-size: 3rem; font-weight: bold; color: ${status === 404 ? "#58a6ff" : "#f85149"}; margin: 0; }
    .error-msg { color: #8b949e; margin: 0.5rem 0 0; }
  </style>
</head>
<body>
  <div class="error-card">
    <h1 class="error-code">${status}</h1>
    <p class="error-msg">${this.escapeHTML(message)}</p>
  </div>
</body>
</html>`;

    return {
      html,
      css: "",
      js: "",
      status,
      headers: { "Content-Type": "text/html; charset=utf-8" },
      fromCache: false,
      durationMs: performance.now() - startTime,
    };
  }

  /**
   * Render an API route (.twm) -- execute the handler for the given HTTP method.
   * Returns a Response object from the handler.
   */
  async renderRoute(
    pathname: string,
    method: string,
    request: Request,
    params?: Record<string, string>
  ): Promise<Response> {
    const tree = this.getRouteTree();
    if (!tree) {
      return new Response(JSON.stringify({ error: "home/ directory not found" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    const match = matchRoute(tree, pathname);
    if (!match) {
      return new Response(JSON.stringify({ error: "Route not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    const routeFile = match.node.files.find(f => f.type === "route");
    if (!routeFile) {
      return new Response(JSON.stringify({ error: "Not an API route" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Route params go ON the request (request.params.id etc.);
    // the 4th argument is the project rootDir for lib/ imports.
    const reqWithParams: any = request;
    try { reqWithParams.params = params || match.params; } catch { /* frozen */ }
    const result = await executeRouteHandler(
      routeFile.absolutePath, method, reqWithParams,
      (this as any).rootDir || (this as any).options?.rootDir,
    );
    // Convert the {status, json|html|text} result into a proper Response.
    // json (or the legacy `body` alias) -> application/json; html -> text/html;
    // text -> text/plain.
    const contentType =
      result.html !== undefined ? "text/html; charset=utf-8"
      : result.text !== undefined ? "text/plain; charset=utf-8"
      : "application/json";
    const body =
      result.html !== undefined ? result.html
      : result.text !== undefined ? result.text
      : JSON.stringify(result.json ?? {});
    return new Response(body, {
      status: result.status,
      headers: { "Content-Type": contentType, ...(result.headers ?? {}) },
    });
  }

  /**
   * Execute root middleware.twm if it exists.
   * Returns a Response if middleware intercepted, or void to continue.
   */
  async runMiddleware(pathname: string, request: Request): Promise<Response | void> {
    const middlewarePath = join(this.rootDir, "middleware.twm");
    if (!existsSync(middlewarePath)) return;

    // Check if the middleware should match this path
    const mod = await loadTWMModule(middlewarePath, this.rootDir);
    if (mod.config?.matcher && !shouldMatchMiddleware(mod.config.matcher, pathname)) {
      return; // Path not matched -- skip middleware
    }

    return executeMiddleware(middlewarePath, request, this.rootDir);
  }

  /** Clear all caches. */
  clearCache(): void {
    this.compiledCache.clear();
    this.renderCache.clear();
  }

  /** Get cache statistics. */
  getCacheStats(): { compiled: number; renders: number; routeCount: number } {
    return {
      compiled: this.compiledCache.size,
      renders: this.renderCache.size,
      routeCount: this.routeTree ? this.countNodes(this.routeTree) : 0,
    };
  }

  private countNodes(node: RouteNode): number {
    let count = node.files.length;
    for (const child of node.children) {
      count += this.countNodes(child);
    }
    return count;
  }
}

/**
 * Create a render pipeline instance.
 */
export function createRenderPipeline(opts: RenderPipelineOptions): RenderPipeline {
  return new RenderPipeline(opts);
}
