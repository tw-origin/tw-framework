import { createCommand } from "./create";
import { devCommand } from "./dev";
import { buildCommand } from "./build";
import { serveCommand } from "./serve";
import { shipCommand } from "./ship";
import { adapterCommand } from "./adapter";
import { testCommand } from "./test";
import { checkCommand } from "./check";
import { pluginCommand } from "./plugin";
import { lspCommand } from "./lsp";
import { doctorCommand } from "./doctor";
import { helpText } from "../help";
import { parseArgs, colors } from "../args";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

// Read the version from package.json at runtime so it never drifts from
// the published version (bundled CLI: dist/../package.json, source: ../../package.json).
const VERSION = (() => {
  try {
    const bd = (globalThis as any).__TW_BUNDLE_DIR as string | undefined;
    const pj = bd ? join(bd, "..", "package.json") : new URL("../../package.json", import.meta.url).pathname;
    return (JSON.parse(readFileSync(pj, "utf-8")).version as string) ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

const commands: Record<string, () => Promise<void>> = {
  create: createCommand,
  dev: devCommand,
  build: buildCommand,
  serve: serveCommand,
  ship: shipCommand,
  adapter: adapterCommand,
  check: checkCommand,
  test: testCommand,
  plugin: pluginCommand,
  lsp: lspCommand,
  doctor: doctorCommand,
};

export async function run(): Promise<void> {
  const parsed = parseArgs(process.argv);

  if (!parsed.command || parsed.command === "--help" || parsed.command === "-h" || parsed.command === "help") {
    console.log(helpText);
    return;
  }

  if (parsed.command === "--version" || parsed.command === "-v") {
    console.log(`  ${colors.bold("tw")} ${colors.cyan(`v${VERSION}`)}`);
    return;
  }

  let handler = commands[parsed.command];
  if (!handler) {
    // Plugin commands: `tw <name>` runs a handler a plugin registered with
    // api.registerCommand(). The manager collects them (getCommands) but the
    // CLI never consulted it, so a registered command only printed the help.
    try {
      const { loadPlugins } = await import("@tw/plugins");
      // The plugins array in tw.config.ts is the only switch, so the config
      // has to be read before the plugin commands can be collected. A missing
      // or unreadable config just means no plugins -- never a failed command.
      let pluginCfg: any = undefined;
      const cfgPath = join(process.cwd(), "tw.config.ts");
      if (existsSync(cfgPath)) {
        try {
          const { twImportTs } = await import("@tw/shared/tw/node-import");
          const cfgMod: any = await twImportTs(cfgPath);
          pluginCfg = cfgMod?.default ?? cfgMod;
        } catch { /* a broken config is not this path's problem */ }
      }
      const pm: any = await loadPlugins(process.cwd(), pluginCfg);
      const cmd = pm?.getCommands?.()[parsed.command];
      if (typeof cmd === "function") {
        handler = async () => { await cmd(process.argv.slice(3)); };
      }
    } catch { /* plugins are optional */ }
  }
  if (!handler) {
    console.error(`  ${colors.red("?")} Unknown command: ${parsed.command}`);
    console.log("\n" + helpText);
    process.exit(1);
  }

  try {
    await handler();
  } catch (err: any) {
    console.error(`\n  ${colors.red("?")} ${err.message}\n`);
    if (process.env.TW_DEBUG === "1") {
      console.error(err.stack);
    }
    process.exit(1);
  }
}

export { buildCommand } from "./build";
export { checkCommand } from "./check";
export { createCommand, slugify } from "./create";
export { devCommand } from "./dev";
export { pluginCommand } from "./plugin";
export { serveCommand } from "./serve";
export { shipCommand } from "./ship";
export { adapterCommand } from "./adapter";
