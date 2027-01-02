/**
 * Build Profiler -- measures compile, bundle, and render performance.
 *
 * It reports per-file compile time, per-stage breakdown, cache hits,
 * bundle size per route, and suggestions for optimization.
 *
 * Usage:
 *   tw build --profile    -> full profiling
 *   tw build --trace       -> per-file trace (Chrome DevTools format)
 */

export interface BuildProfile {
  totalMs: number;
  stages: StageProfile[];
  files: FileProfile[];
  routes: RouteProfile[];
  cache: CacheProfile;
  bundles: BundleProfile[];
  suggestions: string[];
}

export interface StageProfile {
  name: string;
  ms: number;
  files: number;
}

export interface FileProfile {
  path: string;
  compileMs: number;
  tokenizeMs: number;
  parseMs: number;
  codegenMs: number;
  cacheHit: boolean;
  sizeBytes: number;
  outputSizeBytes: number;
}

export interface RouteProfile {
  path: string;
  renderMs: number;
  htmlSize: number;
  cssSize: number;
  jsSize: number;
  totalSize: number;
  mode: string;
}

export interface CacheProfile {
  hits: number;
  misses: number;
  hitRate: number;
  size: number;
  evictions: number;
}

export interface BundleProfile {
  name: string;
  size: number;
  gzipSize: number;
  modules: number;
  treeshaken: number;
}

// --- Profiler --------------------------------------------------------

const timers = new Map<string, { start: number; files: number }>();
const stageResults: StageProfile[] = [];
const fileResults: FileProfile[] = [];

export function startStage(name: string, files: number = 0) {
  timers.set(name, { start: performance.now(), files });
}

export function endStage(name: string): number {
  const timer = timers.get(name);
  if (!timer) return 0;
  const ms = performance.now() - timer.start;
  stageResults.push({ name, ms, files: timer.files });
  timers.delete(name);
  return ms;
}

export function recordFile(
  path: string,
  compileMs: number,
  breakdown: { tokenize: number; parse: number; codegen: number },
  cacheHit: boolean,
  sizeBytes: number,
  outputSizeBytes: number
) {
  fileResults.push({
    path,
    compileMs,
    tokenizeMs: breakdown.tokenize,
    parseMs: breakdown.parse,
    codegenMs: breakdown.codegen,
    cacheHit,
    sizeBytes,
    outputSizeBytes,
  });
}

export function generateReport(routes: RouteProfile[], bundles: BundleProfile[], cache: CacheProfile): BuildProfile {
  const totalMs = stageResults.reduce((sum, s) => sum + s.ms, 0);
  const suggestions: string[] = [];

  // Generate optimization suggestions
  for (const file of fileResults) {
    if (!file.cacheHit && file.compileMs > 50) {
      suggestions.push(`Slow compile: ${file.path} (${file.compileMs.toFixed(1)}ms) -- consider splitting`);
    }
    if (file.outputSizeBytes > 50_000) {
      suggestions.push(`Large output: ${file.path} (${(file.outputSizeBytes / 1024).toFixed(1)}KB) -- reduce content`);
    }
  }

  for (const route of routes) {
    if (route.jsSize > 100_000) {
      suggestions.push(`Large JS bundle: ${route.path} (${(route.jsSize / 1024).toFixed(1)}KB) -- use code splitting`);
    }
  }

  if (cache.hitRate < 0.5) {
    suggestions.push(`Low cache hit rate (${(cache.hitRate * 100).toFixed(0)}%) -- check cache key strategy`);
  }

  return {
    totalMs,
    stages: [...stageResults],
    files: [...fileResults],
    routes,
    cache,
    bundles,
    suggestions,
  };
}

/**
 * Format the report as a colored terminal output.
 */
export function formatReport(report: BuildProfile): string {
  const lines: string[] = [];

  lines.push("\n+- TW Build Report -----------------------------+");
  lines.push(`| Total: ${report.totalMs.toFixed(1)}ms`);

  lines.push("| ");
  lines.push("| Stages:");
  for (const stage of report.stages) {
    const bar = "?".repeat(Math.min(20, Math.round(stage.ms / report.totalMs * 20)));
    lines.push(`|   ${stage.name.padEnd(20)} ${stage.ms.toFixed(1).padStart(8)}ms ${bar}`);
  }

  lines.push("| ");
  lines.push("| Routes:");
  for (const route of report.routes) {
    const totalKB = (route.totalSize / 1024).toFixed(1);
    lines.push(`|   ${route.path.padEnd(30)} ${totalKB.padStart(8)}KB (${route.mode})`);
  }

  lines.push("| ");
  lines.push("| Cache:");
  lines.push(`|   Hit rate: ${(report.cache.hitRate * 100).toFixed(0)}% (${report.cache.hits}/${report.cache.hits + report.cache.misses})`);

  if (report.suggestions.length > 0) {
    lines.push("| ");
    lines.push("| Suggestions:");
    for (const s of report.suggestions) {
      lines.push(`|   * ${s}`);
    }
  }

  lines.push("+--------------------------------------------------+");

  return lines.join("\n");
}
