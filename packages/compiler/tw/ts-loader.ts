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

/**
 * A path createRequire() will accept.
 *
 * In the ESM bundle `import.meta.url` is a real file URL. In the CJS bundle
 * esbuild replaces `import.meta` with `{}`, so `.url` is undefined and
 * createRequire(undefined) throws -- getTS() would have failed silently for
 * every `tw-framework/testing` user. __filename is the CJS equivalent.
 */
function requireBase(): string {
  const meta = import.meta as { url?: string };
  if (meta && typeof meta.url === "string" && meta.url) return meta.url;
  if (typeof __filename === "string" && __filename) return __filename;
  return process.cwd() + "/";
}

export function getTS(): TS {
  if (cached) return cached;
  const req = nodeCreateRequire(requireBase());
  try {
    cached = req("typescript") as TS;
  } catch (err) {
    // Say what is missing and how to fix it instead of a bare MODULE_NOT_FOUND.
    throw new Error(
      'tw-framework needs the "typescript" package at runtime. ' +
        'It should have been installed as a dependency -- run `npm install typescript` ' +
        "(or `bun add typescript`) in this project.",
      { cause: err },
    );
  }
  return cached;
}
