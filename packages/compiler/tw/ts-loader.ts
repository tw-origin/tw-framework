/**
 * Lazy TypeScript loader.
 *
 * `import * as ts from "typescript"` at module scope meant every CLI command
 * paid for TypeScript's ~600 ms parse, including `tw --version`. TypeScript is
 * 9.5 MB; loading it eagerly made `tw --version` 1058 ms -> 2226 ms once it was
 * externalised from the bundle.
 *
 * Every call site is synchronous, so `await import()` is not available there.
 * `createRequire` gives a synchronous require inside ESM; in the CJS bundle
 * (`testing.cjs`) esbuild rewrites `import.meta.url` to a __filename shim, so
 * the same helper works in both.
 */
import { createRequire as nodeCreateRequire } from "node:module";

type TS = typeof import("typescript");

let cached: TS | null = null;

export function getTS(): TS {
  if (cached) return cached;
  const req = nodeCreateRequire(import.meta.url);
  cached = req("typescript") as TS;
  return cached;
}
