/** Plugin system -- lifecycle hooks, middleware injection, plugin API. */

import { existsSync, readdirSync } from "node:fs";
import { join, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { resolvePlugin, PLUGIN_KEYWORD } from "./resolve";

// --- Hook Types --------------------------------------------------------------

export type HookName =
  | "beforeCompile"
  | "afterCompile"
  | "beforeParse"
  | "afterParse"
  | "beforeGenerate"
  | "afterGenerate"
  | "beforeOptimize"
  | "afterOptimize"
  | "beforeTransform"
  | "afterTransform"
  | "beforeServe"
  | "afterServe"
  | "onRequest"
  | "onResponse"
  | "onError"
  | "onFileChange"
  | "onBuildStart"
  | "onBuildEnd"
  | "onDevServerStart"
  | "onDevServerStop"
  | "registerRoutes"
  | "registerMiddleware"
  | "registerComponents"
  | "registerDirectives";

export type HookHandler = (ctx: any, ...args: any[]) => unknown | Promise<unknown>;

export interface HookEntry {
  name: HookName;
  handler: HookHandler;
  priority: number;
  pluginName: string;
}

// --- Plugin Interface -------------------------------------------------------

/**
 * A capability a plugin declares in `needs`. The shape is `"<kind>:<value>"`:
 *
 *   "env:DATABASE_URL"      an environment variable
 *   "net:api.example.com"   a network host (host only, no port or path)
 *   "fs:read" / "fs:write"  filesystem access
 *   "route:/__analytics"    a route the plugin registers
 *
 * It is a declaration, not a sandbox -- a plugin still runs as full server
 * code. `tw plugin audit` compares it against the plugin's source.
 */
export type PluginNeed =
  | `env:${string}`
  | `net:${string}`
  | "fs:read"
  | "fs:write"
  | `route:${string}`
  | (string & {});

/** Split a `needs` entry into kind and value, or null when the shape is wrong. */
export function parseNeed(need: string): { kind: string; value: string } | null {
  const i = need.indexOf(":");
  if (i <= 0) return null;
  const kind = need.slice(0, i);
  const value = need.slice(i + 1);
  if (!["env", "net", "fs", "route"].includes(kind)) return null;
  if (kind === "fs" && value !== "read" && value !== "write") return null;
  if (!value) return null;
  return { kind, value };
}

export interface TWPlugin {
  name: string;
  version: string;
  description?: string;
  dependencies?: string[];
  /** What the plugin says it needs -- see PluginNeed. */
  needs?: PluginNeed[];
  priority?: number;
  /** Options passed from tw.config.ts (`{ name, options: {...} }` entries). */
  options?: any;

  setup?(api: PluginAPI): void | Promise<void>;
  teardown?(): void | Promise<void>;

  hooks?: Partial<Record<HookName, HookHandler>>;
  commands?: Record<string, (args: string[]) => void>;
  routes?: { method: string; path: string; handler: (ctx: any) => any }[];
  middleware?: ((ctx: any, next: () => Promise<void>) => Promise<void>)[];
  components?: Record<string, unknown>;
  directives?: Record<string, unknown>;
}

// --- Plugin API --------------------------------------------------------------

export class PluginAPI {
  private plugin: TWPlugin;
  private manager: PluginManager;

  constructor(plugin: TWPlugin, manager: PluginManager) {
    this.plugin = plugin;
    this.manager = manager;
  }

  on(hook: HookName, handler: HookHandler, priority: number = 50): void {
    this.manager.registerHook(hook, handler, priority, this.plugin.name);
  }

  once(hook: HookName, handler: HookHandler): void {
    const wrapped: HookHandler = async (ctx, ...args) => {
      this.manager.unregisterHook(hook, wrapped);
      return handler(ctx, ...args);
    };
    this.manager.registerHook(hook, wrapped, 0, this.plugin.name);
  }

  off(hook: HookName, handler: HookHandler): void {
    this.manager.unregisterHook(hook, handler);
  }

  registerRoute(method: string, path: string, handler: (ctx: any) => any): void {
    if (!this.plugin.routes) this.plugin.routes = [];
    this.plugin.routes.push({ method, path, handler });
  }

  registerMiddleware(mw: (ctx: any, next: () => Promise<void>) => Promise<void>): void {
    if (!this.plugin.middleware) this.plugin.middleware = [];
    this.plugin.middleware.push(mw);
  }

  registerComponent(name: string, component: any): void {
    if (!this.plugin.components) this.plugin.components = {};
    this.plugin.components[name] = component;
  }

  registerDirective(name: string, handler: any): void {
    if (!this.plugin.directives) this.plugin.directives = {};
    this.plugin.directives[name] = handler;
  }

  registerCommand(name: string, handler: (args: string[]) => void): void {
    if (!this.plugin.commands) this.plugin.commands = {};
    this.plugin.commands[name] = handler;
  }

  getConfig(): any {
    return this.manager.getConfig();
  }

  getLogger(): any {
    return this.manager.getLogger();
  }

  emit(hook: HookName, ctx: any, ...args: any[]): Promise<unknown[]> {
    return this.manager.runHook(hook, ctx, ...args) as unknown as Promise<unknown[]>;
  }
}

// --- Plugin Manager ---------------------------------------------------------

export class PluginManager {
  private plugins: Map<string, TWPlugin> = new Map();
  private hooks: Map<HookName, HookEntry[]> = new Map();
  private loaded: boolean = false;
  private config: any;
  private logger: any;
  private failedPlugins: Set<string> = new Set();

  constructor(config?: any, logger?: any) {
    this.config = config ?? {};
    this.logger = logger ?? console;
  }

  register(plugin: TWPlugin): void {
    if (this.plugins.has(plugin.name)) {
      this.logger.warn?.(`Plugin already registered: ${plugin.name}`);
      return;
    }

    this.plugins.set(plugin.name, plugin);

    // Register hooks from plugin.hooks
    if (plugin.hooks) {
      for (const [name, handler] of Object.entries(plugin.hooks)) {
        this.registerHook(name as HookName, handler as HookHandler, plugin.priority ?? 50, plugin.name);
      }
    }

    // Run setup if present
    if (plugin.setup) {
      const api = new PluginAPI(plugin, this);
      plugin.setup(api);
    }

    this.logger.log?.(`  Plugin registered: ${plugin.name} v${plugin.version}`);
  }

  unregister(name: string): void {
    const plugin = this.plugins.get(name);
    if (!plugin) return;

    // Run teardown
    if (plugin.teardown) {
      plugin.teardown();
    }

    // Remove hooks
    for (const [hookName, entries] of this.hooks) {
      this.hooks.set(hookName, entries.filter((e) => e.pluginName !== name));
    }

    this.plugins.delete(name);
    this.logger.log?.(`  Plugin unregistered: ${name}`);
  }

  registerHook(name: HookName, handler: HookHandler, priority: number = 50, pluginName: string = "unknown"): void {
    if (!this.hooks.has(name)) {
      this.hooks.set(name, []);
    }
    this.hooks.get(name)!.push({ name, handler, priority, pluginName });
  }

  unregisterHook(name: HookName, handler: HookHandler): void {
    const entries = this.hooks.get(name);
    if (!entries) return;
    this.hooks.set(name, entries.filter((e) => e.handler !== handler));
  }

  async runHooks(name: HookName, ctx: any, ...args: any[]): Promise<unknown[]> {
    const entries = this.hooks.get(name);
    if (!entries || entries.length === 0) return [];

    // Sort by priority (lower = earlier)
    const sorted = [...entries].sort((a, b) => a.priority - b.priority);
    const results: any[] = [];

    for (const entry of sorted) {
      // Failure isolation: a plugin that threw once is disabled for the
      // rest of this server's lifetime -- one bad plugin never takes the
      // site down or slows every request with repeated errors.
      if (this.failedPlugins.has(entry.pluginName)) continue;
      try {
        const result = await entry.handler(ctx, ...args);
        results.push(result);
      } catch (err: any) {
        this.failedPlugins.add(entry.pluginName);
        this.logger.error?.(`  Plugin disabled after error [${entry.pluginName}.${name}]: ${err?.message ?? err}`);
      }
    }

    return results;
  }

  async runHook(name: HookName, ctx: any, ...args: any[]): Promise<unknown> {
    const results = await this.runHooks(name, ctx, ...args);
    // Interception hooks (onRequest / onResponse) expect a returned Response to
    // short-circuit the request. A plugin that does not handle that path returns
    // undefined, and returning only the LAST result dropped an earlier plugin's
    // Response -- e.g. @tw/plugin-health stopped answering /health as soon as
    // @tw/plugin-sitemap was enabled after it. First non-undefined wins.
    for (const r of results) if (r !== undefined) return r;
    return undefined;
  }

  // Value-chaining hook: each plugin receives the previous plugin's return
  // value and may return a new one. The transform:* and optimize:asset hooks
  // use this to rewrite content (docs/plugins.md). A hook that returns
  // undefined leaves the value unchanged, so a plugin can inspect without
  // modifying. Same failure isolation as runHooks.
  async runHookChain<T>(name: HookName, value: T, ...args: any[]): Promise<T> {
    const entries = this.hooks.get(name);
    if (!entries || entries.length === 0) return value;

    const sorted = [...entries].sort((a, b) => a.priority - b.priority);
    let current = value;

    for (const entry of sorted) {
      if (this.failedPlugins.has(entry.pluginName)) continue;
      try {
        const result = await entry.handler(current, ...args);
        if (result !== undefined) current = result as T;
      } catch (err: any) {
        this.failedPlugins.add(entry.pluginName);
        this.logger.error?.(`  Plugin disabled after error [${entry.pluginName}.${name}]: ${err?.message ?? err}`);
      }
    }

    return current;
  }

  // Load plugins from a directory
  async loadFromDir(pluginsDir: string): Promise<void> {
    if (!existsSync(pluginsDir)) return;

    const entries = readdirSync(pluginsDir);
    for (const entry of entries) {
      const ext = extname(entry).toLowerCase();
      if (![".ts", ".js", ".mjs"].includes(ext)) continue;

      const filePath = join(pluginsDir, entry);
      try {
        const mod = await import(filePath);
        const plugin = mod.default ?? mod;
        if (plugin && plugin.name) {
          this.register(plugin);
        }
      } catch (err: any) {
        this.logger.error?.(`  Failed to load plugin ${entry}: ${err.message}`);
      }
    }
  }

  // Load from config
  async loadFromConfig(config: { plugins: (string | { name: string; options?: any })[] }): Promise<void> {
    if (!config.plugins || !Array.isArray(config.plugins)) return;

    for (const entry of config.plugins) {
      const name = typeof entry === "string" ? entry : entry.name;
      const options = typeof entry === "string" ? {} : entry.options ?? {};

      try {
        const mod = await import(name);
        const PluginClass = mod.default ?? mod;
        const plugin = typeof PluginClass === "function" ? new PluginClass(options) : PluginClass;
        if (plugin && plugin.name) {
          this.register(plugin);
        }
      } catch (err: any) {
        this.logger.error?.(`  Failed to load plugin ${name}: ${err.message}`);
      }
    }
  }

  getPlugin(name: string): TWPlugin | undefined {
    return this.plugins.get(name);
  }

  getAllPlugins(): TWPlugin[] {
    return [...this.plugins.values()];
  }

  getAllRoutes(): { method: string; path: string; handler: (ctx: any) => any; pluginName: string }[] {
    const routes: any[] = [];
    for (const plugin of this.plugins.values()) {
      if (plugin.routes) {
        for (const route of plugin.routes) {
          routes.push({ ...route, pluginName: plugin.name });
        }
      }
    }
    return routes;
  }

  getAllMiddleware(): ((ctx: any, next: () => Promise<void>) => Promise<void>)[] {
    const mws: any[] = [];
    for (const plugin of this.plugins.values()) {
      if (plugin.middleware) {
        mws.push(...plugin.middleware);
      }
    }
    return mws;
  }

  getAllComponents(): Record<string, unknown> {
    const components: Record<string, unknown> = {};
    for (const plugin of this.plugins.values()) {
      if (plugin.components) {
        Object.assign(components, plugin.components);
      }
    }
    return components;
  }

  getAllDirectives(): Record<string, unknown> {
    const directives: Record<string, unknown> = {};
    for (const plugin of this.plugins.values()) {
      if (plugin.directives) {
        Object.assign(directives, plugin.directives);
      }
    }
    return directives;
  }

  getCommands(): Record<string, (args: string[]) => void> {
    const commands: Record<string, (args: string[]) => void> = {};
    for (const plugin of this.plugins.values()) {
      if (plugin.commands) {
        Object.assign(commands, plugin.commands);
      }
    }
    return commands;
  }

  getConfig(): any {
    return this.config;
  }

  getLogger(): any {
    return this.logger;
  }

  /** All registered (and not failed) plugins. */
  list(): TWPlugin[] {
    return [...this.plugins.values()].filter((p) => !this.failedPlugins.has(p.name));
  }

  /** Disable a plugin at runtime (its hooks stop firing). */
  disablePlugin(name: string): void {
    this.failedPlugins.add(name);
  }

  size(): number {
    return this.plugins.size;
  }

  getHookCount(): number {
    let total = 0;
    for (const entries of this.hooks.values()) {
      total += entries.length;
    }
    return total;
  }
}

export type { Plugin, PluginContext } from "./manager";
export { EventSystem, HookMiddleware, HookSystem, LifecycleHooks, MiddlewareSystem, createEventSystem, createHookMiddleware, createHookSystem, createLifecycleHooks, createMiddlewareSystem } from "./hooks";
export type { HookContext } from "./hooks";

// --- App-level plugin loading ------------------------------------------------

/**
 * Load the plugins for a TW app.
 *
 * Resolution rule (config is the authority):
 *   1. `config.plugins` array in tw.config.ts -- entries are names
 *      (`"hit-counter"` -> `plugins/hit-counter.ts`) or relative paths.
 *      A plugin file that exists but is not listed does NOT run.
 *   2. No `plugins` field + a `plugins/` directory exists -- every `.ts`
 *      file in it is loaded (zero-config mode).
 *
 * Every plugin is loaded in isolation: a file that fails to import or
 * export a valid plugin object is skipped with a warning, never thrown.
 */
/**
 * A plugin's `dependencies` could not be met (missing, or a cycle). Callers
 * rethrow this one -- every other plugin problem is a warning and the build
 * carries on.
 */
export class PluginDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PluginDependencyError";
  }
}

/**
 * Order loaded plugins so a dependency is registered (and its setup() runs)
 * before the plugin that needs it. Throws when a dependency is missing or the
 * graph has a cycle.
 */
function orderByDependency(
  loaded: { spec: string; plugin: TWPlugin }[],
): { spec: string; plugin: TWPlugin }[] {
  const byName = new Map<string, { spec: string; plugin: TWPlugin }>();
  for (const e of loaded) byName.set(e.plugin.name, e);

  for (const e of loaded) {
    for (const dep of e.plugin.dependencies ?? []) {
      if (!byName.has(dep)) {
        throw new PluginDependencyError(
          `Plugin ${e.plugin.name} needs ${dep} -- add ${dep} to plugins in tw.config.ts`,
        );
      }
    }
  }

  const out: { spec: string; plugin: TWPlugin }[] = [];
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const visit = (name: string): void => {
    const st = state.get(name);
    if (st === "done") return;
    if (st === "visiting") {
      const i = stack.indexOf(name);
      throw new PluginDependencyError(
        "Plugin dependency cycle: " + [...stack.slice(i), name].join(" -> "),
      );
    }
    state.set(name, "visiting");
    stack.push(name);
    const entry = byName.get(name)!;
    for (const dep of entry.plugin.dependencies ?? []) visit(dep);
    stack.pop();
    state.set(name, "done");
    out.push(entry);
  };
  for (const e of loaded) visit(e.plugin.name);
  return out;
}

export async function loadPlugins(
  rootDir: string,
  config?: any,
  logger?: any,
  opts?: { bust?: number },
): Promise<PluginManager> {
  const manager = new PluginManager(config, logger);
  const pluginsDir = join(rootDir, "plugins");
  const cfgList: any[] | null = Array.isArray(config?.plugins) ? config.plugins : null;

  // The `plugins` array in tw.config.ts is the only switch: a file sitting in
  // plugins/ loads only when it is named there. Nothing is scanned.
  const specs: string[] = [];
  for (const entry of cfgList ?? []) {
    if (typeof entry === "string") specs.push(entry);
    else if (entry && typeof entry === "object" && typeof entry.name === "string") specs.push(entry.name);
  }

  // Files in plugins/ that the registry does not name -- reported, not loaded.
  const listed = new Set(specs);
  const notListed: string[] = [];
  if (existsSync(pluginsDir)) {
    for (const file of readdirSync(pluginsDir)) {
      if (!/\.(ts|js|mjs)$/.test(file) || file.endsWith(".d.ts")) continue;
      const name = file.replace(/\.(ts|js|mjs)$/, "");
      if (!listed.has(name)) notListed.push(name);
    }
  }

  // Phase 1: import every plugin object. The dependency graph is built from
  // the plugin names, so nothing may register before all of them are known.
  const loaded: { spec: string; plugin: TWPlugin }[] = [];
  const notFound: string[] = [];
  for (const spec of specs) {
    // A spec is a local file (plugins/<spec>.ts), an explicit path, or an npm
    // package (tw-plugin-*, @scope/tw-plugin-*, @tw/plugin-*). The resolver
    // tries them in that order so every existing project keeps working.
    const resolved = resolvePlugin(spec, rootDir);
    if (resolved.error || !resolved.file) {
      notFound.push(spec);
      (logger ?? console).warn?.(`  Plugin not found, skipped: ${spec}`);
      continue;
    }
    if (resolved.kind === "package" && resolved.missingKeyword) {
      (logger ?? console).warn?.(
        `  Plugin package "${spec}" has no "${PLUGIN_KEYWORD}" keyword in package.json — ` +
        `it loads, but it will not appear in plugin search. Add the keyword to publish it.`,
      );
    }
    try {
      // A .ts plugin needs a transform on Node (it cannot import TypeScript
      // directly); twImportTs does that, and is a plain import on Bun. A .js or
      // .mjs plugin loads as-is on both.
      // `bust` re-imports a module the cache already holds (tw dev reload).
      const bust = opts?.bust;
      const mod: any = /\.ts$/.test(resolved.file)
        ? await (await import("@tw/shared/tw/node-import")).twImportTs(resolved.file, bust)
        : await import(pathToFileURL(resolved.file).href + (bust ? "?v=" + bust : ""));
      const plugin: TWPlugin | undefined = mod.default ?? mod.plugin;
      if (!plugin || typeof plugin.name !== "string") {
        (logger ?? console).warn?.(`  Plugin skipped (no name export): ${spec}`);
        continue;
      }
      const cfgEntry = cfgList?.find((e: any) => e && typeof e === "object" && e.name === plugin.name);
      if (cfgEntry?.options) plugin.options = cfgEntry.options;
      loaded.push({ spec, plugin });
    } catch (err: any) {
      (logger ?? console).warn?.(`  Plugin failed to load (${spec}): ${err?.message ?? err}`);
    }
  }

  // Phase 2: dependency-first order, then register (which runs setup()).
  for (const { spec, plugin } of orderByDependency(loaded)) {
    try {
      manager.register(plugin);
    } catch (err: any) {
      // A plugin whose setup() throws is skipped, not fatal -- the same
      // warning it produced when register ran inside the import loop.
      (logger ?? console).warn?.(`  Plugin failed to load (${spec}): ${err?.message ?? err}`);
    }
  }

  // Declared needs: an env var that is not set is a warning, never a failure.
  for (const { plugin } of loaded) {
    for (const need of plugin.needs ?? []) {
      const parsed = parseNeed(String(need));
      if (!parsed) {
        (logger ?? console).warn?.(
          `  Plugin ${plugin.name}: unknown need "${need}" -- allowed: env:NAME, net:host, fs:read, fs:write, route:/path`,
        );
        continue;
      }
      if (parsed.kind === "env" && process.env[parsed.value] === undefined) {
        (logger ?? console).warn?.(`  Plugin ${plugin.name} needs env ${parsed.value} -- it is not set`);
      }
    }
  }

  // One short summary per load: who came up, and who did not and why.
  const loadedNames = loaded.map((e) => e.plugin.name);
  const out = logger ?? console;
  if (notListed.length > 0) {
    out.warn?.(
      `  plugins/ has ${notListed.length} file${notListed.length === 1 ? "" : "s"} not listed in tw.config.ts` +
        ` -- not loaded: ${notListed.join(", ")}. Add them to plugins in tw.config.ts.`,
    );
  }
  if (loadedNames.length > 0 || notListed.length > 0 || notFound.length > 0) {
    const missing = [
      ...notListed.map((n) => `${n} (not in tw.config.ts)`),
      ...notFound.map((n) => `${n} (not found)`),
    ];
    out.log?.(
      "  Plugins: loaded " + (loadedNames.length ? loadedNames.join(", ") : "none") +
        (missing.length ? " | not loaded: " + missing.join(", ") : ""),
    );
  }

  return manager;
}

// --- Distribution ------------------------------------------------------------
// Resolve a plugin specifier (local file, path, or npm package) and the
// conventions that make a plugin discoverable on npm.
export {
  resolvePlugin,
  classifySpec,
  resolvePackageFile,
  readPackageManifest,
  hasPluginKeyword,
  isExplicitPath,
  PLUGIN_KEYWORD,
  COMMUNITY_PREFIX,
  OFFICIAL_SCOPE,
} from "./resolve";
export type { ResolvedPlugin, PluginSpecKind } from "./resolve";

// --- Upgrade -----------------------------------------------------------------
// Keep the plugins a project depends on current. Official plugins track the
// framework, so they are the default target.
export {
  planUpgrade,
  outdated,
  readPluginSpecs,
  extractPluginsArray,
  pluginsArrayRange,
  splitTopLevel,
  entryName,
  installedVersion,
  fetchLatest,
  fetchLatestVersion,
  compareVersions,
  looksLikeSpec,
} from "./upgrade";
export type { UpgradePlan, PlanOptions, PluginTier, LatestResult } from "./upgrade";
