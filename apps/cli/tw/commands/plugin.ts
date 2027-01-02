/** tw plugin -- manage project plugins (app-level plugins/ directory). */

import { stripCommentsStringAware, maskSourceStringsAndComments } from "@tw/shared";
import { readPluginSpecs, pluginsArrayRange, splitTopLevel, entryName, parseNeed } from "@tw/plugins";
import { join } from "node:path";
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";

/** Parse the `plugins: [...]` array out of tw.config.ts text (cross-runtime,
 *  no import needed -- the file may be TS that node cannot import). */
function readConfigPlugins(cfgPath: string): string[] {
  if (!existsSync(cfgPath)) return [];
  const src = stripCommentsStringAware(readFileSync(cfgPath, "utf-8"));
  // Shared reader: it understands string entries AND object entries
  // ({ name: "x", options: { ... } }) without splitting on their commas.
  return readPluginSpecs(src);
}

/** Add a name to the plugins array in tw.config.ts (creates the array if missing). */
function addConfigPlugin(cfgPath: string, name: string): boolean {
  if (!existsSync(cfgPath)) {
    writeFileSync(cfgPath, `export default {\n  plugins: ["${name}"],\n};\n`);
    return true;
  }
  const src = stripCommentsStringAware(readFileSync(cfgPath, "utf-8"));
  if (new RegExp(`["'\`]${name}["'\`]`).test(src)) return false; // already there
  const m = /plugins\s*:\s*\[([^\]]*)\]/s.exec(src);
  if (m) {
    const inner = m[1].trim();
    const next = inner.length ? `${inner}, "${name}"` : `"${name}"`;
    writeFileSync(cfgPath, src.replace(m[0], `plugins: [${next}]`));
  } else {
    // add the field to the default export object
    const idx = src.lastIndexOf("}");
    if (idx === -1) return false;
    writeFileSync(cfgPath, src.slice(0, idx) + `  plugins: ["${name}"],\n` + src.slice(idx));
  }
  return true;
}

/** Remove a name from the plugins array in tw.config.ts. */
function removeConfigPlugin(cfgPath: string, name: string): boolean {
  if (!existsSync(cfgPath)) return false;
  const src = readFileSync(cfgPath, "utf-8");
  // maskSourceStringsAndComments is SAME-LENGTH (it blanks strings/comments in
  // place), so a range found in the mask is valid against the original source.
  // stripCommentsStringAware removes text and would shift every index.
  const masked = maskSourceStringsAndComments(src);
  const range = pluginsArrayRange(masked);
  if (!range) return false;
  // Read the entries from the ORIGINAL source: the mask blanks string contents,
  // so names would come back empty. The range is still valid because masking
  // preserves length.
  const entries = splitTopLevel(src.slice(range.start, range.end));
  const kept = entries.map((e) => e.trim()).filter((e) => e && entryName(e) !== name);
  if (kept.length === entries.filter((e) => e.trim()).length) return false; // nothing matched
  // Rebuild ONLY the array body; every other plugin entry keeps its options.
  const body = kept.length ? " " + kept.join(", ") + " " : "";
  writeFileSync(cfgPath, src.slice(0, range.start) + body + src.slice(range.end));
  return true;
}

function listPluginFiles(rootDir: string): string[] {
  const dir = join(rootDir, "plugins");
  if (!existsSync(dir)) return [];
  // The loader accepts .ts, .js and .mjs -- the list has to show all three.
  return readdirSync(dir).filter((f: string) => /\.(ts|js|mjs)$/.test(f) && !f.endsWith(".d.ts"));
}

/** Search the npm registry for packages carrying the `tw-plugin` keyword. */
async function searchPlugins(term: string): Promise<void> {
  const q = term ? `keywords:tw-plugin ${term}` : "keywords:tw-plugin";
  const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=25`;
  console.log(`\n  tw plugin search${term ? ` "${term}"` : ""}  (npm keyword: tw-plugin)\n`);
  let body: any;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`registry returned ${res.status}`);
    body = await res.json();
  } catch (e: any) {
    console.error(`  Could not reach the npm registry: ${e?.message ?? e}`);
    console.error("  Search manually: https://www.npmjs.com/search?q=keywords:tw-plugin\n");
    return;
  }
  const objects: any[] = body?.objects ?? [];
  if (objects.length === 0) {
    console.log("  No plugins found. Publish one with the `tw-plugin` keyword to appear here.\n");
    return;
  }
  for (const o of objects) {
    const p = o.package ?? {};
    const dl = o.downloads?.weekly ? `  ${o.downloads.weekly}/wk` : "";
    const official = String(p.name ?? "").startsWith("@tw/") ? " [official]" : "";
    console.log(`    ${String(p.name ?? "?")}@${p.version ?? "?"}${official}${dl}`);
    if (p.description) console.log(`      ${p.description}`);
  }
  console.log(`\n  Install one with: tw plugin install <package>\n`);
}

/** Install a plugin package with the project's package manager, then enable it. */
async function installPlugin(rootDir: string, pkg: string): Promise<void> {
  const cfgPath = join(rootDir, "tw.config.ts");
  const { detectPackageManager, runInstall } = await import("@tw/shared");
  const manager = detectPackageManager(rootDir).manager;
  console.log(`\n  Installing ${pkg} with ${manager}...`);
  const ok = runInstall(rootDir, manager, [pkg], { stdio: "inherit" });
  if (!ok) {
    console.error(`  Install failed. Run it yourself: ${manager} add ${pkg}\n`);
    process.exit(1);
  }
  // Enable it, keyed by the package name (the resolver loads it from node_modules).
  addConfigPlugin(cfgPath, pkg);
  console.log(`  Installed and enabled: ${pkg}`);
  console.log("  Start the server with Bun: tw serve\n");
}

/** Scaffold a publishable plugin package: tw-plugin-<name>/ ready for npm. */
async function initPluginPackage(rootDir: string, name: string): Promise<void> {
  if (!/^[a-z0-9-]+$/.test(name)) {
    console.error("Usage: tw plugin init <name>   (lowercase letters, digits, hyphens)");
    process.exit(1);
  }
  const pkgName = name.startsWith("tw-plugin-") ? name : `tw-plugin-${name}`;
  const dir = join(rootDir, pkgName);
  if (existsSync(dir)) {
    console.error(`  Already exists: ${pkgName}/`);
    process.exit(1);
  }
  mkdirSync(join(dir, "src"), { recursive: true });

  const manifest = {
    name: pkgName,
    version: "0.1.0",
    description: "A TW Framework plugin",
    type: "module",
    main: "./dist/index.js",
    types: "./dist/index.d.ts",
    files: ["dist"],
    // This keyword is what makes the plugin discoverable by `tw plugin search`
    // and any TW plugin directory.
    keywords: ["tw-plugin", "tw-framework"],
    peerDependencies: { "tw-framework": ">=2.0.0" },
    license: "MIT",
  };
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest, null, 2) + "\n");

  const src = `import type { TWPlugin } from "tw-framework/plugins";

/**
 * ${pkgName} -- one plugin, one job.
 *
 * Published plugins are installed with \`tw plugin install ${pkgName}\` and
 * enabled in tw.config.ts like any other plugin.
 */
const plugin: TWPlugin = {
  name: "${name}",
  version: "0.1.0",
  description: "A TW Framework plugin",
  priority: 50,

  setup(api) {
    // Return a Response to short-circuit, or undefined to pass through.
    api.on("onRequest", (ctx) => {
      if (ctx.url.pathname === "/__${name}") {
        return new Response("hello from ${name}", { headers: { \"content-type\": \"text/plain\" } });
      }
    });
  },
};

export default plugin;
`;
  writeFileSync(join(dir, "src", "index.ts"), src);

  const readme = `# ${pkgName}

A TW Framework plugin.

## Install

\`\`\`bash
tw plugin install ${pkgName}
\`\`\`

That installs it and adds it to \`plugins\` in your \`tw.config.ts\`. Start the
server with Bun (\`tw serve\`) — plugins load as TypeScript modules.

## What it does

Describe the hooks and routes this plugin registers.
`;
  writeFileSync(join(dir, "README.md"), readme);

  const gitignore = "node_modules/\ndist/\n*.log\n";
  writeFileSync(join(dir, ".gitignore"), gitignore);

  console.log(`\n  Created ${pkgName}/`);
  console.log(`    package.json      name + the "tw-plugin" keyword (required for search)`);
  console.log(`    src/index.ts      the plugin`);
  console.log(`    README.md         usage`);
  console.log(`\n  Next:`);
  console.log(`    cd ${pkgName}`);
  console.log("    npm publish          (once the name is free and you are logged in)");
  console.log(`    tw plugin install ${pkgName}   (from a project, to try it)\n`);
}

/** Upgrade the plugins a project depends on. Official by default; --all widens. */
async function upgradePlugins(rootDir: string, opts: { all: boolean; dryRun: boolean }): Promise<void> {
  const cfgPath = join(rootDir, "tw.config.ts");
  if (!existsSync(cfgPath)) {
    console.error("  No tw.config.ts here. Run this from a project root.\n");
    process.exit(1);
  }
  const { readPluginSpecs, planUpgrade, outdated } = await import("@tw/plugins");
  const specs: string[] = readPluginSpecs(readFileSync(cfgPath, "utf-8"));
  if (specs.length === 0) {
    console.log("\n  No plugins in tw.config.ts -- nothing to upgrade.\n");
    return;
  }

  console.log(`\n  tw plugin upgrade${opts.all ? " --all" : ""}${opts.dryRun ? " (dry run)" : ""}\n`);
  const plans = await planUpgrade(specs, { all: opts.all, rootDir });

  for (const p of plans) {
    const label = p.spec.padEnd(30);
    if (p.skipped) { console.log(`    ${label} skipped (${p.skipped})`); continue; }
    if (p.behind) {
      console.log(`    ${label} ${p.installed} -> ${p.latest}   update available`);
    } else {
      console.log(`    ${label} ${p.installed}   up to date`);
    }
  }

  const todo = outdated(plans);
  if (todo.length === 0) {
    const skipped = plans.filter((p) => p.skipped).length;
    console.log(skipped > 0
      ? `\n  Nothing to update. ${skipped} entr${skipped === 1 ? "y" : "ies"} skipped (see above).\n`
      : "\n  Everything is current.\n");
    return;
  }

  if (opts.dryRun) {
    console.log(`\n  ${todo.length} update(s) available. Run without --dry-run to apply.\n`);
    return;
  }

  const { detectPackageManager, runInstall } = await import("@tw/shared");
  const manager = detectPackageManager(rootDir).manager;
  console.log(`\n  Upgrading ${todo.length} plugin(s) with ${manager}...`);
  const ok = runInstall(rootDir, manager, todo.map((p) => `${p.spec}@latest`), { stdio: "inherit" });
  console.log(ok
    ? "  Done. Restart the server (tw serve) to pick up the new versions.\n"
    : "  Some installs failed -- run the command printed above by hand.\n");
  if (!ok) process.exit(1);
}


// --- tw plugin audit ---------------------------------------------------------

export type AuditSeverity = "HIGH" | "MEDIUM" | "LOW";

export interface AuditFinding {
  file: string;
  line: number;
  severity: AuditSeverity;
  category: string;
  message: string;
}

/** Lines that are only a comment -- skipped so a rule name in prose is not a hit. */
function isCommentLine(line: string): boolean {
  const t = line.trim();
  return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*");
}

/**
 * Static review of one plugin source. Not a sandbox: it flags the shapes that
 * are worth a human look, with the line they sit on.
 */
export function auditPluginSource(source: string, file: string): AuditFinding[] {
  const out: AuditFinding[] = [];
  const add = (line: number, severity: AuditSeverity, category: string, message: string) =>
    out.push({ file, line, severity, category, message });

  const lines = source.split("\n");
  // The code-shape rules read a masked copy: `eval(` inside a string or a
  // comment is not code. The mask is the same length, so line numbers still
  // line up; a literal value (a URL, a route path) is read from the original
  // line, and only once the masked line says the call is real code.
  const code = maskSourceStringsAndComments(source).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const c = code[i] ?? "";
    if (isCommentLine(line)) continue;
    const n = i + 1;

    // HIGH: code execution
    if (/\beval\s*\(/.test(c)) add(n, "HIGH", "eval", "eval() runs arbitrary code");
    if (/\bnew\s+Function\s*\(/.test(c)) add(n, "HIGH", "eval", "new Function() builds a function from a string");
    if (/\bchild_process\b/.test(c) || /\b(exec|execSync|execFile|spawn|spawnSync)\s*\(/.test(c))
      add(n, "HIGH", "process", "starts a child process");

    // MEDIUM: environment, network, filesystem, encoding, routes
    if (/\bprocess\.env\b/.test(c)) {
      const m = /process\.env(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[\s*["']([^"']+)["']\s*\])/.exec(line);
      add(n, "MEDIUM", "env", "reads process.env" + (m ? "." + (m[1] ?? m[2]) : ""));
    }
    if (/\bfetch\s*\(/.test(c)) add(n, "MEDIUM", "network", "makes a network request (fetch)");
    if (/\bhttps?\s*\.\s*(request|get)\s*\(/.test(c)) add(n, "MEDIUM", "network", "makes a network request (http)");
    if (/\bnet\s*\.\s*(connect|createConnection)\s*\(/.test(c)) add(n, "MEDIUM", "network", "opens a socket (net)");
    if (/\bnew\s+WebSocket\s*\(/.test(c)) add(n, "MEDIUM", "network", "opens a WebSocket");
    if (/\bdns\s*\.\s*(lookup|resolve)/.test(c)) add(n, "MEDIUM", "network", "does a DNS lookup");
    if (/\b(writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream)\s*\(/.test(c))
      add(n, "MEDIUM", "fs-write", "writes to the filesystem");
    if (/\b(rmSync|rm|unlinkSync|unlink|renameSync|rename|mkdirSync|mkdir)\s*\(/.test(c))
      add(n, "MEDIUM", "fs-write", "changes the filesystem");
    if (/\batob\s*\(/.test(c) || (/\bBuffer\s*\.\s*from\s*\(/.test(c) && /["']base64["']/.test(line)))
      add(n, "MEDIUM", "base64", "decodes base64 (hidden text)");

    // registerRoute(method, path, handler) -- the path is the SECOND argument.
    if (/registerRoute\s*\(/.test(c)) {
      const rr = /registerRoute\s*\(\s*["'`][^"'`]*["'`]\s*,\s*["'`]([^"'`]+)["'`]/.exec(line);
      if (!rr) {
        add(n, "MEDIUM", "route", "registers a route whose path is not a literal -- check it");
      } else if (!rr[1].startsWith("/__")) {
        add(n, "MEDIUM", "route", `registers a public route: ${rr[1]}`);
      }
    }

    // The plugin object's own `routes: [{ method, path, handler }]` array is
    // served too, and follows the same rule. A route entry carries a method or
    // a handler on the same line; a bare `path: "/x"` is more likely an
    // http.request option and is not a route.
    if (/\bpath\s*:/.test(c) && /\b(method|handler)\s*:/.test(c)) {
      const rp = /\bpath\s*:\s*["'`](\/[^"'`]*)["'`]/.exec(line);
      if (rp && !rp[1].startsWith("/__")) {
        add(n, "MEDIUM", "route", `registers a public route: ${rp[1]}`);
      }
    }

    // LOW: read-only filesystem access, worth knowing about
    if (/\b(readFile|readFileSync|createReadStream)\s*\(/.test(c))
      add(n, "LOW", "fs-read", "reads a file");
  }
  return out;
}

// --- needs: declared vs used ------------------------------------------------

export interface PluginUsage {
  envs: { name: string; line: number }[];
  routes: { path: string; line: number }[];
  hosts: { host: string; line: number }[];
  hostUnknown: number[];
  fsWrites: number[];
  fsReads: number[];
}

/** What the source actually touches, with the line it happens on. */
export function collectPluginUsage(source: string): PluginUsage {
  const u: PluginUsage = { envs: [], routes: [], hosts: [], hostUnknown: [], fsWrites: [], fsReads: [] };
  const lines = source.split("\n");
  // Same rule as auditPluginSource: the masked copy says whether the call is
  // code, the original line supplies the literal value.
  const code = maskSourceStringsAndComments(source).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const c = code[i] ?? "";
    if (isCommentLine(line)) continue;
    const n = i + 1;

    if (/\bprocess\.env\b/.test(c)) {
      let m: RegExpExecArray | null;
      const envRe = /process\.env(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[\s*["']([^"']+)["']\s*\])/g;
      while ((m = envRe.exec(line))) u.envs.push({ name: m[1] ?? m[2], line: n });
      // const { JWT_SECRET, DB_URL } = process.env
      const de = /\{([^}]*)\}\s*=\s*process\.env\b/.exec(line);
      if (de) {
        for (const raw of de[1].split(",")) {
          const name = raw.split(":")[0].trim();
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) u.envs.push({ name, line: n });
        }
      }
    }

    if (/registerRoute\s*\(/.test(c)) {
      const rr = /registerRoute\s*\(\s*["'`][^"'`]*["'`]\s*,\s*["'`]([^"'`]+)["'`]/.exec(line);
      if (rr) u.routes.push({ path: rr[1], line: n });
    }
    // A route entry carries a method or a handler on the same line; a bare
    // `path: "/x"` is more likely an http.request option and is not a route.
    if (/\bpath\s*:/.test(c) && /\b(method|handler)\s*:/.test(c)) {
      const rp = /\bpath\s*:\s*["'`](\/[^"'`]*)["'`]/.exec(line);
      if (rp) u.routes.push({ path: rp[1], line: n });
    }

    // A host comes from a literal URL -- fetch(...), new URL(...) -- or from a
    // hostname option (http.request({ hostname: "..." })).
    if (/\b(?:fetch|https?\.(?:get|request))\s*\(/.test(c)) {
      const fl = /(?:fetch|https?\.(?:get|request))\s*\(\s*["'`](https?:\/\/([^"'`\/\s]+))/.exec(line);
      if (fl) u.hosts.push({ host: fl[2], line: n });
      else u.hostUnknown.push(n);
    } else if (/\bnew\s+URL\s*\(/.test(c)) {
      const nu = /new\s+URL\s*\(\s*["'`](https?:\/\/([^"'`\/\s]+))/.exec(line);
      if (nu) u.hosts.push({ host: nu[2], line: n });
    } else if (/\bhost(?:name)?\s*:/.test(c)) {
      const hn = /\bhost(?:name)?\s*:\s*["'`]([A-Za-z0-9.-]+)["'`]/.exec(line);
      if (hn) u.hosts.push({ host: hn[1], line: n });
    }

    if (/\b(writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|rmSync|unlinkSync|renameSync|mkdirSync)\s*\(/.test(c))
      u.fsWrites.push(n);
    if (/\b(readFile|readFileSync|createReadStream)\s*\(/.test(c)) u.fsReads.push(n);
  }
  return u;
}

/** The `needs: [...]` literal in a plugin source, as written. */
export function extractNeeds(source: string): string[] {
  const m = /\bneeds\s*:\s*\[([\s\S]*?)\]/.exec(source);
  if (!m) return [];
  const out: string[] = [];
  const re = /["'`]([^"'`]+)["'`]/g;
  let x: RegExpExecArray | null;
  while ((x = re.exec(m[1]))) out.push(x[1]);
  return out;
}

/** Declared needs against what the source does: undeclared use, or a need nobody uses. */
export function auditPluginNeeds(source: string, needs: string[] | undefined, file: string): AuditFinding[] {
  const out: AuditFinding[] = [];
  const declared = new Set((needs ?? []).map(String));
  const u = collectPluginUsage(source);
  const add = (line: number, severity: AuditSeverity, message: string) =>
    out.push({ file, line, severity, category: "needs", message });

  for (const need of declared) {
    if (!parseNeed(need)) {
      add(0, "LOW", `unknown need "${need}" -- allowed: env:NAME, net:host, fs:read, fs:write, route:/path`);
    }
  }
  for (const e of u.envs) {
    if (!declared.has("env:" + e.name))
      add(e.line, "MEDIUM", `uses env ${e.name} but needs does not declare it (add "env:${e.name}")`);
  }
  for (const r of u.routes) {
    if (!declared.has("route:" + r.path))
      add(r.line, "MEDIUM", `registers route ${r.path} but needs does not declare it (add "route:${r.path}")`);
  }
  for (const h of u.hosts) {
    if (!declared.has("net:" + h.host))
      add(h.line, "MEDIUM", `calls ${h.host} but needs does not declare it (add "net:${h.host}")`);
  }
  for (const line of u.hostUnknown) {
    add(line, "MEDIUM", "network call to a host that is not a literal -- declare net:<host> and check it by hand");
  }
  if (u.fsWrites.length > 0 && !declared.has("fs:write")) {
    add(u.fsWrites[0], "MEDIUM", 'writes to the filesystem but needs does not declare "fs:write"');
  }
  if (u.fsReads.length > 0 && !declared.has("fs:read")) {
    add(u.fsReads[0], "LOW", 'reads a file but needs does not declare "fs:read"');
  }

  for (const need of declared) {
    const parsed = parseNeed(need);
    if (!parsed) continue;
    let used = false;
    if (parsed.kind === "env") used = u.envs.some((e) => e.name === parsed.value);
    else if (parsed.kind === "route") used = u.routes.some((r) => r.path === parsed.value);
    else if (parsed.kind === "net") used = u.hosts.some((h) => h.host === parsed.value);
    else if (parsed.kind === "fs") used = parsed.value === "write" ? u.fsWrites.length > 0 : u.fsReads.length > 0;
    if (!used) add(0, "LOW", `declared but not used: ${need}`);
  }
  return out;
}

async function auditPlugins(rootDir: string, strict: boolean): Promise<void> {
  const cfgPath = join(rootDir, "tw.config.ts");
  const enabled = readConfigPlugins(cfgPath);
  const files = listPluginFiles(rootDir);

  console.log("\n  tw plugin audit -- enabled plugins\n");
  if (enabled.length === 0) {
    console.log("  no plugins enabled -- add names to plugins: [...] in tw.config.ts\n");
    return;
  }

  const { resolvePlugin } = await import("@tw/plugins");
  const { scanSourceForSecrets } = await import("./secret-scan");

  const findings: AuditFinding[] = [];
  let audited = 0;
  for (const spec of enabled) {
    const resolved: any = resolvePlugin(spec, rootDir);
    if (resolved?.error || !resolved?.file) {
      console.warn(`  ! plugin not found, skipped: ${spec}`);
      continue;
    }
    let src = "";
    try { src = readFileSync(resolved.file, "utf-8"); } catch {
      console.warn(`  ! could not read plugin source: ${spec}`);
      continue;
    }
    audited++;
    const rel = resolved.file.startsWith(rootDir) ? resolved.file.slice(rootDir.length + 1) : resolved.file;
    const own = auditPluginSource(src, rel);
    // Hardcoded secrets reuse the existing scanner: TW311 is the confirmed
    // shape (private key block, AWS pair), the rest are pattern matches. The
    // scanner's wording is about browser bundles, so the browser-only codes are
    // skipped (our own env line already covers process.env) and the message is
    // reworded for a plugin, which is server code.
    for (const f of scanSourceForSecrets(src, rel)) {
      if (f.code === "TW314" || f.code === "TW315") continue;
      own.push({
        file: rel,
        line: f.line,
        severity: f.code === "TW311" ? "HIGH" : "MEDIUM",
        category: "secret",
        message: f.message.replace(" — this file reaches the browser", " in the plugin source"),
      });
    }
    // The plugin's own declaration, compared against the source.
    const declaredNeeds = extractNeeds(src);
    own.push(...auditPluginNeeds(src, declaredNeeds, rel));
    for (const need of declaredNeeds) {
      const parsed = parseNeed(need);
      if (parsed?.kind === "env" && process.env[parsed.value] === undefined) {
        own.push({ file: rel, line: 0, severity: "MEDIUM", category: "needs", message: `needs env ${parsed.value} -- it is not set` });
      }
    }

    own.sort((a, b) => a.line - b.line);
    console.log(`  ${rel}`);
    console.log(`    needs: ${declaredNeeds.length ? declaredNeeds.join(", ") : "(none declared)"}`);
    for (const f of own) {
      const at = f.line > 0 ? `line ${String(f.line).padEnd(4)} ` : "          ";
      console.log(`    ${f.severity.padEnd(6)} ${at}${f.category.padEnd(9)} ${f.message}`);
    }
    if (own.length === 0) console.log("    no findings");
    findings.push(...own);
  }

  // Files in plugins/ that the registry does not name: a warning only.
  const listed = new Set(enabled);
  const notListed = files.map((f) => f.replace(/\.(ts|js|mjs)$/, "")).filter((n) => !listed.has(n));
  if (notListed.length > 0) {
    console.warn(
      `  plugins/ has ${notListed.length} file${notListed.length === 1 ? "" : "s"} not listed in tw.config.ts` +
        ` -- not loaded: ${notListed.join(", ")}. Add them to plugins in tw.config.ts.`,
    );
  }

  const count = (sev: AuditSeverity) => findings.filter((f) => f.severity === sev).length;
  console.log(
    `\n  ${audited} plugin${audited === 1 ? "" : "s"} audited: ${count("HIGH")} HIGH, ${count("MEDIUM")} MEDIUM, ${count("LOW")} LOW`,
  );
  console.log("  A plugin runs with your server's privileges -- review every finding.\n");

  if (strict && count("HIGH") > 0) {
    console.error("  --strict: HIGH findings present\n");
    process.exit(1);
  }
}

export async function pluginCommand(): Promise<void> {
  const action = process.argv[3] || "list";
  const rootDir = process.cwd();
  const cfgPath = join(rootDir, "tw.config.ts");

  switch (action) {
    case "list": {
      const enabled = readConfigPlugins(cfgPath);
      const files = listPluginFiles(rootDir);
      console.log("\n  tw plugin -- project plugins\n");
      if (enabled.length === 0) {
        console.log("  no plugins field in tw.config.ts -- nothing is loaded; add names to plugins: [...]");
      }
      console.log(`  plugins/ directory: ${files.length === 0 ? "(no plugin files)" : ""}`);
      for (const f of files) {
        const name = f.replace(/\.(ts|js|mjs)$/, "");
        const on = enabled.includes(name);
        const state = on ? "enabled" : "disabled (not in tw.config.ts plugins)";
        console.log(`    ${name.padEnd(24)} ${state}`);
        // What the plugin declares it needs, when it declares anything.
        try {
          const needs = extractNeeds(readFileSync(join(rootDir, "plugins", f), "utf-8"));
          if (needs.length > 0) console.log(`    ${"".padEnd(24)} needs: ${needs.join(", ")}`);
        } catch { /* unreadable source: the state line above is enough */ }
      }
      if (files.length === 0) {
        console.log("    (create one with: tw plugin create <name>)");
      }
      console.log(`\n  tw.config.ts plugins: [${enabled.map((e) => `"${e}"`).join(", ")}]`);
      console.log("  Config is the authority: a listed plugin runs, an unlisted one does not.");
      console.log("  Shared plugins: tw plugin search | install <pkg> | init <name> | audit\n");
      break;
    }

    case "audit": {
      await auditPlugins(rootDir, process.argv.includes("--strict"));
      break;
    }

    case "upgrade": {
      const all = process.argv.includes("--all");
      const dryRun = process.argv.includes("--dry-run");
      await upgradePlugins(rootDir, { all, dryRun });
      break;
    }

    case "init": {
      const name = process.argv[4];
      if (!name) { console.error("Usage: tw plugin init <name>"); process.exit(1); }
      await initPluginPackage(rootDir, name);
      break;
    }

    case "search": {
      await searchPlugins(process.argv[4] ?? "");
      break;
    }

    case "install": {
      const pkg = process.argv[4];
      if (!pkg) { console.error("Usage: tw plugin install <package>"); process.exit(1); }
      await installPlugin(rootDir, pkg);
      break;
    }

    case "add": {
      const name = process.argv[4];
      if (!name) { console.error("Usage: tw plugin add <name>"); process.exit(1); }
      if (!existsSync(join(rootDir, "plugins", `${name}.ts`))) {
        console.error(`  No file plugins/${name}.ts -- create it first: tw plugin create ${name}`);
        process.exit(1);
      }
      const added = addConfigPlugin(cfgPath, name);
      console.log(added ? `  Enabled plugin: ${name} (added to tw.config.ts)` : `  Already enabled: ${name}`);
      break;
    }

    case "remove": {
      const name = process.argv[4];
      if (!name) { console.error("Usage: tw plugin remove <name>"); process.exit(1); }
      const removed = removeConfigPlugin(cfgPath, name);
      console.log(removed ? `  Disabled plugin: ${name} (removed from tw.config.ts)` : `  Was not enabled: ${name}`);
      break;
    }

    case "create": {
      const name = process.argv[4];
      if (!name || !/^[a-z0-9-]+$/.test(name)) {
        console.error("Usage: tw plugin create <name>   (lowercase letters, digits, hyphens)");
        process.exit(1);
      }
      const camel = name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      const pluginsDir = join(rootDir, "plugins");
      mkdirSync(pluginsDir, { recursive: true });
      const file = join(pluginsDir, `${name}.ts`);
      if (existsSync(file)) {
        console.error(`  Already exists: plugins/${name}.ts`);
        process.exit(1);
      }
      writeFileSync(file, `/** ${name} - TW Framework plugin */

import type { TWPlugin } from "@tw/plugins";

const ${camel}: TWPlugin = {
  name: "${name}",
  version: "2.0.0",
  description: "A TW Framework plugin",

  setup(api) {
    // Hooks: onRequest, onResponse, onError fire on every request.
    api.on("onRequest", (ctx) => {
      // ctx.request, ctx.url
    });

    // Example: register a route the plugin serves itself.
    // api.registerRoute("GET", "/__${name}/health", () => ({ status: 200, json: { ok: true } }));
  },
};

export default ${camel};
`);
      addConfigPlugin(cfgPath, name);
      console.log(`  Created plugins/${name}.ts and enabled it in tw.config.ts`);
      console.log(`  Run \`tw serve\` -- its hooks and routes are live.`);
      break;
    }

    default:
      console.log("\n  Usage: tw plugin <command>\n");
      console.log("  Local plugins (your project):");
      console.log("    list              List plugins/ files and their enabled state");
      console.log("    create <name>     Scaffold a new plugin in plugins/ and enable it");
      console.log("    add <name>        Enable a plugins/ file in tw.config.ts");
      console.log("    remove <name>     Disable a plugin in tw.config.ts\n");
      console.log("  Shared plugins (npm packages):");
      console.log("    init <name>       Scaffold a publishable tw-plugin-<name> package");
      console.log("    search [term]     Find plugins on npm by the tw-plugin keyword");
      console.log("    install <pkg>     Install a plugin package and enable it");
      console.log("    upgrade           Upgrade official plugins (--all, --dry-run)\n");
      console.log("  Publish your own: name it tw-plugin-<x>, add the \"tw-plugin\" keyword,");
      console.log("  npm publish. See docs/plugin-distribution.md.\n");
  }
}
