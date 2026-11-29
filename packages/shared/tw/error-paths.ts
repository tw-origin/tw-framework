/**
 * Turn the temp filenames the loader creates back into the files the developer
 * actually wrote.
 *
 * Two shapes exist:
 *   Bun  -- a sibling `.<name>.tw-override-<pid>-<seq>-<rand><ext>`
 *   Node -- `tw-<safe>.mjs` in tmpdir, produced by esbuild
 *
 * The Bun name is fully reversible from the string alone, so it needs no state.
 * The Node name is lossy (every non-alphanumeric character became `_`), so the
 * inline source map captured at import time is the only way back; it is kept in
 * memory after the bundle file is deleted.
 *
 * Nothing here touches global error hooks: `Error.prepareStackTrace` would
 * rewrite the user's own errors too, which is not ours to do.
 */

/** Bun: `.<name>.tw-override-<pid>-<seq>-<rand><ext>` -> `<name><ext>`. */
const BUN_TEMP = /(\/|^)\.([^/\s:()]+?)\.tw-override-[a-z0-9]+-[a-z0-9]+-[a-z0-9]+(\.[A-Za-z0-9]+)(?=[:)\s"'>]|$)/g;

export function rewriteBunTempPaths(text: string): string {
  if (!text.includes("tw-override-")) return text;
  return text.replace(BUN_TEMP, "$1$2$3");
}

/** Node: bundle URL -> its source map, kept after the file is deleted. */
const nodeMaps = new Map<string, any>();

export function registerNodeMap(bundleUrl: string, sourceMapJson: string): void {
  try {
    const mod: any = (globalThis as any).__TW_NODE_MODULE ?? null;
    if (!mod) return;
    if (typeof mod.SourceMap !== "function") return;
    const payload = JSON.parse(sourceMapJson);
    nodeMaps.set(bundleUrl, new mod.SourceMap(payload));
  } catch { /* no map available -- frames keep the bundle path */ }
}

/** Pull the inline map out of an esbuild bundle. */
export function extractInlineSourceMap(bundleText: string): string | null {
  const m = bundleText.match(/\/\/# sourceMappingURL=data:application\/json;base64,([A-Za-z0-9+/=]+)/);
  if (!m) return null;
  try { return Buffer.from(m[1], "base64").toString("utf-8"); } catch { return null; }
}

/**
 * Rewrite every frame that points at a known Node bundle.
 * `findEntry` takes 0-based line and column.
 */
export function rewriteNodeBundlePaths(text: string): string {
  if (!nodeMaps.size || !text.includes(".mjs")) return text;
  return text.replace(/(file:\/\/)?([^\s:()]+\.mjs):(\d+):(\d+)/g, (whole, proto, file, line, col) => {
    const url = (proto ?? "") + file;
    const sm = nodeMaps.get(url) ?? nodeMaps.get("file://" + file);
    if (!sm) return whole;
    let entry: any = null;
    try { entry = sm.findEntry(Number(line) - 1, Number(col) - 1); } catch { return whole; }
    if (!entry?.originalSource) return whole;
    const orig = String(entry.originalSource).replace(/^file:\/\//, "");
    return `${orig}:${(entry.originalLine ?? 0) + 1}:${(entry.originalColumn ?? 0) + 1}`;
  });
}

/** Both runtimes, in one call. */
export function rewriteTempPaths(text: string): string {
  return rewriteNodeBundlePaths(rewriteBunTempPaths(text));
}

/**
 * Rewrite an error in place: its stack, its message, and -- for a Bun
 * AggregateError from a failed import -- every `errors[].position.file`.
 * Returns the same object so a call site can `throw rewriteError(e)`.
 */
export function rewriteError(err: any): any {
  if (!err) return err;
  // Each field is guarded on its own: a frozen or read-only error must not stop
  // the others from being mapped, and must never throw at a catch site.
  const set = (obj: any, key: string, value: string) => {
    try { obj[key] = value; } catch { /* frozen / read-only -- leave it */ }
  };
  const map = (value: unknown): string | null => {
    if (typeof value !== "string") return null;
    try { return rewriteTempPaths(value); } catch { return null; }
  };
  try {
    const stack = map(err.stack);
    if (stack !== null) set(err, "stack", stack);
    const message = map(err.message);
    if (message !== null) set(err, "message", message);
    if (Array.isArray(err.errors)) {
      for (const inner of err.errors) {
        try {
          const im = map(inner?.message);
          if (im !== null) set(inner, "message", im);
          if (inner?.position?.file) {
            const f = map(inner.position.file);
            if (f !== null) set(inner.position, "file", f);
          }
          const ist = map(inner?.stack);
          if (ist !== null) set(inner, "stack", ist);
        } catch { /* one bad inner error must not stop the rest */ }
      }
    }
  } catch { /* best effort -- never mask the original error */ }
  return err;
}
