import path from "node:path";
import { isAgentPluginsSchema, readRootManifest } from "../agent-plugins.js";
import {
  type ConfigFile,
  configPath,
  effectiveConfig,
  parseConfigText,
} from "../config.js";
import { MARKETPLACE_DIR, PLUGIN_MANIFEST_FILE } from "../constants.js";
import { JsonFileError, parseJson } from "../fsutils.js";
import {
  type Marketplace,
  marketplacePath,
  type PluginManifest,
  resolveLocalPluginDir,
} from "../marketplace.js";
import type { VirtualFs } from "../vfs.js";
import type { RepairContext, RepairOptions, RepairPlugin } from "./types.js";

/** POSIX path of `abs` relative to the marketplace root. */
export function relPath(root: string, abs: string): string {
  return path.relative(root, abs).split(path.sep).join("/") || ".";
}

/** An error message whose path is relative to the marketplace root. */
export function rootRelativeError(root: string, err: unknown): string {
  if (err instanceof JsonFileError) {
    const at =
      err.line !== undefined
        ? ` at line ${err.line}, column ${err.column}`
        : "";
    return `${relPath(root, err.file)}: invalid JSON${at} (${err.reason})`;
  }
  return (err as Error).message ?? String(err);
}

function readText(fs: VirtualFs, abs: string): string | undefined {
  try {
    return fs.readText(abs);
  } catch {
    return undefined;
  }
}

function readPlugin(
  root: string,
  fs: VirtualFs,
  dir: string,
  catalogName: string | undefined,
  inPluginRoot: boolean,
): RepairPlugin {
  const claudePath = path.join(dir, MARKETPLACE_DIR, PLUGIN_MANIFEST_FILE);
  const plugin: RepairPlugin = {
    dir,
    rel: relPath(root, dir),
    name: catalogName ?? path.basename(dir),
    inPluginRoot,
    claudePath,
  };
  const text = readText(fs, claudePath);
  if (text !== undefined) {
    try {
      const data = parseJson<unknown>(text, claudePath);
      if (data && typeof data === "object" && !Array.isArray(data)) {
        plugin.claude = data as PluginManifest;
      } else {
        plugin.claudeText = text;
        plugin.claudeError = `${relPath(root, claudePath)}: must contain a JSON object`;
      }
    } catch (err) {
      plugin.claudeText = text;
      plugin.claudeError = rootRelativeError(root, err);
    }
  }
  plugin.root = readRootManifest(dir, fs);
  if (catalogName === undefined) {
    const manifestName =
      plugin.claude?.name ??
      (isAgentPluginsSchema(plugin.root?.$schema)
        ? (plugin.root?.name as string | undefined)
        : undefined);
    if (typeof manifestName === "string" && manifestName)
      plugin.name = manifestName;
  }
  return plugin;
}

function isPluginDir(fs: VirtualFs, dir: string): boolean {
  return (
    fs.exists(path.join(dir, MARKETPLACE_DIR, PLUGIN_MANIFEST_FILE)) ||
    isAgentPluginsSchema(readRootManifest(dir, fs)?.$schema)
  );
}

/**
 * Read everything the rules need through `fs` (disk + staged corrections):
 * the catalog, agmk.json and the local plugins — those the catalog points at
 * and those found under the plugin root.
 */
export function loadContext(
  root: string,
  fs: VirtualFs,
  options: RepairOptions,
): RepairContext {
  const catalogPath = marketplacePath(root);
  const catalogText = readText(fs, catalogPath);
  let mp: Marketplace | undefined;
  let catalogError: string | undefined;
  if (catalogText === undefined) {
    catalogError = `${relPath(root, catalogPath)}: not found`;
  } else {
    try {
      const data = parseJson<unknown>(catalogText, catalogPath);
      if (
        data &&
        typeof data === "object" &&
        !Array.isArray(data) &&
        Array.isArray((data as Marketplace).plugins)
      ) {
        mp = data as Marketplace;
      } else {
        catalogError = `${relPath(root, catalogPath)}: must be an object with a "plugins" array`;
      }
    } catch (err) {
      catalogError = rootRelativeError(root, err);
    }
  }

  const cfgPath = configPath(root);
  const configText = readText(fs, cfgPath);
  let configFile: ConfigFile = {};
  let configError: string | undefined;
  if (configText !== undefined) {
    try {
      configFile = parseConfigText(configText, cfgPath);
    } catch (err) {
      configError = rootRelativeError(root, err);
    }
  }
  const config = effectiveConfig(configFile, mp);

  const plugins: RepairPlugin[] = [];
  const seen = new Map<string, RepairPlugin>();
  for (const entry of mp?.plugins ?? []) {
    if (!entry || typeof entry !== "object") continue;
    const dir = resolveLocalPluginDir(root, config, entry);
    if (!dir || seen.has(dir) || !fs.isDirectory(dir)) continue;
    const plugin = readPlugin(root, fs, dir, entry.name, false);
    seen.set(dir, plugin);
    plugins.push(plugin);
  }
  const base = path.resolve(root, config.pluginRoot);
  for (const d of fs.list(base)) {
    if (!d.dir) continue;
    const dir = path.join(base, d.name);
    if (!isPluginDir(fs, dir)) continue;
    const known = seen.get(dir);
    if (known) {
      known.inPluginRoot = true;
      continue;
    }
    const plugin = readPlugin(root, fs, dir, undefined, true);
    seen.set(dir, plugin);
    plugins.push(plugin);
  }

  return {
    root,
    fs,
    options,
    catalogPath,
    catalogText,
    mp,
    catalogError,
    configText,
    configFile,
    configError,
    config,
    plugins,
  };
}
