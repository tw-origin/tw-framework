import { dirname, resolve as resolvePath } from "node:path";
import { readFileSync } from "node:fs";
import { parseWithDetails } from "./parser";

/**
 * The page's own imports, so an interpolation can call an imported helper
 * (`{greet('Suraj')}`) or read an imported constant (`{SAFE_VAL}`).
 *
 * Only relative and `@./` specifiers, and only names the module actually
 * exports -- nothing else is loaded. Returns {} on any failure: a page must
 * still compile when a helper module cannot be read.
 */
export async function resolvePageImports(
  source: string,
  filePath: string,
  rootDir: string,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  try {
    const { twImportTs } = await import("@tw/shared/tw/node-import");
    const parsed: any = parseWithDetails(source, filePath as any);
    const prog = parsed?.program ?? parsed?.ast;
    for (const d of (prog?.directives ?? [])) {
      if (d?.type !== "ImportDirective" || !d.source || d.isTypeOnly) continue;
      const spec = String(d.source);
      if (!(spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("@./"))) continue;
      // `@./x` is project-root relative; `./x` is relative to the page.
      const abs = spec.startsWith("@./")
        ? resolvePath(rootDir, spec.slice(3))
        : resolvePath(dirname(filePath), spec);
      const mod: any = await twImportTs(abs);
      if (d.namespaceImport) out[d.namespaceImport] = mod;
      if (d.defaultImport) out[d.defaultImport] = mod?.default ?? mod;
      for (const it of d.items ?? []) {
        const name = String(it).split(/\s+as\s+/).pop()?.trim();
        if (name && mod && name in mod) out[name] = mod[name];
      }
    }
  } catch (e: any) {
    if (process.env.TW_DEBUG === "1") console.error("[tw] page imports failed:", e?.message ?? e);
  }
  return out;
}

// Import resolution is async (esbuild on Node), but the render pipeline compiles
// synchronously. The map is filled by preloadPageImports in an async context and
// read synchronously at compile time.
const importCache = new Map<string, Record<string, unknown>>();

/** The imports already resolved for this page file, or {}. */
export function pageImportsSync(filePath: string): Record<string, unknown> {
  return importCache.get(filePath) ?? {};
}

/** Resolve (and cache) the imports of each page file. Safe to call repeatedly. */
export async function preloadPageImports(files: string[], rootDir: string): Promise<void> {
  for (const f of files) {
    if (!f || importCache.has(f)) continue;
    let src = "";
    try { src = readFileSync(f, "utf-8"); } catch { importCache.set(f, {}); continue; }
    importCache.set(f, await resolvePageImports(src, f, rootDir));
  }
}
