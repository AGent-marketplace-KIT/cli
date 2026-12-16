import fs from "node:fs";
import path from "node:path";
import {
  claudeManifestFromRoot,
  isAgentPluginsSchema,
  readRootManifest,
  rootManifestPath,
} from "./agent-plugins.js";
import type { AgmkConfig } from "./config.js";
import {
  MARKETPLACE_DIR,
  MARKETPLACE_FILE,
  PLUGIN_MANIFEST_FILE,
} from "./constants.js";
import {
  displayPath,
  readJson,
  UserError,
  writeJson,
  writeJsonIfChanged,
} from "./fsutils.js";

export interface Person {
  name: string;
  email?: string;
  url?: string;
}

/**
 * Object source forms accepted by the official marketplace schema for plugins
 * hosted outside the marketplace repo (fetched by the agent at install time,
 * never vendored into the catalog). See `resolveRemoteSource`.
 */
export type RemotePluginSource =
  | { source: "github"; repo: string; ref?: string; sha?: string }
  | { source: "url"; url: string; ref?: string; sha?: string }
  | {
      source: "git-subdir";
      url: string;
      path: string;
      ref?: string;
      sha?: string;
    };

export interface PluginEntry {
  name: string;
  source: string | Record<string, unknown>;
  description?: string;
  version?: string;
  author?: Person;
  category?: string;
  keywords?: string[];
  homepage?: string;
  [key: string]: unknown;
}

export interface Marketplace {
  $schema?: string;
  name: string;
  owner: Person;
  /** Marketplace description (root level: where Claude Code reads it). */
  description?: string;
  metadata?: {
    /** Legacy location of the description (still read as a fallback). */
    description?: string;
    version?: string;
    /** Legacy (agmk ≤ 0.10): now in agmk.json. */
    pluginRoot?: string;
    /** Legacy (agmk ≤ 0.10): now in agmk.json. */
    targets?: string[];
    [key: string]: unknown;
  };
  plugins: PluginEntry[];
  [key: string]: unknown;
}

export interface PluginManifest {
  name: string;
  version?: string;
  description?: string;
  author?: Person;
  keywords?: string[];
  homepage?: string;
  [key: string]: unknown;
}

export function marketplacePath(root: string): string {
  return path.join(root, MARKETPLACE_DIR, MARKETPLACE_FILE);
}

/** Walk up from cwd until a .claude-plugin/marketplace.json is found. */
export function findMarketplaceRoot(startDir: string): string | undefined {
  let dir = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(marketplacePath(dir))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/**
 * Read the catalog. Invalid JSON is reported with its path, line and column
 * (JsonFileError); a catalog that is not an object with a `plugins` array is a
 * UserError. Both are printed without a stack trace.
 */
export function readMarketplace(root: string): Marketplace {
  const file = marketplacePath(root);
  const mp = readJson<Marketplace>(file);
  if (!mp || typeof mp !== "object" || Array.isArray(mp)) {
    throw new UserError(`${displayPath(file)}: must contain a JSON object`);
  }
  if (!Array.isArray(mp.plugins)) {
    throw new UserError(`${displayPath(file)}: "plugins" must be an array`);
  }
  return mp;
}

/** Marketplace description: root `description`, else `metadata.description`. */
export function marketplaceDescription(mp: Marketplace): string | undefined {
  return mp.description ?? mp.metadata?.description;
}

export function writeMarketplace(root: string, data: Marketplace): void {
  writeJson(marketplacePath(root), data);
}

/** writeMarketplace, only when the content changes. Returns true if written. */
export function writeMarketplaceIfChanged(
  root: string,
  data: Marketplace,
): boolean {
  return writeJsonIfChanged(marketplacePath(root), data);
}

export function pluginRootDir(root: string, config: AgmkConfig): string {
  return path.resolve(root, config.pluginRoot);
}

/**
 * Resolve the on-disk directory of a plugin entry with a relative-path or
 * pluginRoot-relative source. Returns undefined for remote sources
 * (github, url, git-subdir, npm objects).
 */
export function resolveLocalPluginDir(
  root: string,
  config: AgmkConfig,
  entry: PluginEntry,
): string | undefined {
  if (typeof entry.source !== "string") return undefined;
  if (entry.source.startsWith("./") || entry.source.startsWith("../")) {
    return path.resolve(root, entry.source);
  }
  return path.join(pluginRootDir(root, config), entry.source);
}

export interface LocalPlugin {
  dir: string;
  dirName: string;
  /** The manifest file read: `.claude-plugin/plugin.json`, or root `plugin.json`. */
  manifestPath: string;
  manifest: PluginManifest;
  /**
   * True when the plugin has no `.claude-plugin/plugin.json` and its manifest
   * comes from an Agent Plugins root `plugin.json`.
   */
  rootOnly?: boolean;
}

/** A plugin directory whose manifest could not be read. */
export interface LocalPluginError {
  dir: string;
  dirName: string;
  manifestPath: string;
  /** User-facing reason, including the file path (and position for JSON). */
  error: string;
}

export type LocalPluginRead = LocalPlugin | LocalPluginError;

export function isPluginError(p: LocalPluginRead): p is LocalPluginError {
  return "error" in p;
}

/** True when `dir` holds a plugin agmk can read (either manifest). */
export function isPluginDir(dir: string): boolean {
  return (
    fs.existsSync(path.join(dir, MARKETPLACE_DIR, PLUGIN_MANIFEST_FILE)) ||
    isAgentPluginsSchema(readRootManifest(dir)?.$schema)
  );
}

/**
 * Read one plugin's manifest, capturing (not throwing) any failure. A plugin
 * without `.claude-plugin/plugin.json` but with an Agent Plugins root
 * `plugin.json` is read from the latter.
 */
export function readLocalPlugin(dir: string): LocalPluginRead {
  const dirName = path.basename(dir);
  const claudePath = path.join(dir, MARKETPLACE_DIR, PLUGIN_MANIFEST_FILE);
  if (!fs.existsSync(claudePath)) {
    const root = readRootManifest(dir);
    if (root && isAgentPluginsSchema(root.$schema)) {
      return {
        dir,
        dirName,
        manifestPath: rootManifestPath(dir),
        manifest: claudeManifestFromRoot(root),
        rootOnly: true,
      };
    }
  }
  const manifestPath = claudePath;
  try {
    const manifest = readJson<PluginManifest>(manifestPath);
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
      return {
        dir,
        dirName,
        manifestPath,
        error: `${displayPath(manifestPath)}: must contain a JSON object`,
      };
    }
    return { dir, dirName, manifestPath, manifest };
  } catch (err) {
    return { dir, dirName, manifestPath, error: (err as Error).message };
  }
}

/**
 * Scan the plugin root for plugin directories (.claude-plugin/plugin.json, or
 * an Agent Plugins root plugin.json).
 * A manifest that cannot be read is returned as a LocalPluginError, so one
 * broken plugin never stops the commands that process the others.
 */
export function scanLocalPlugins(
  root: string,
  config: AgmkConfig,
): LocalPluginRead[] {
  const base = pluginRootDir(root, config);
  if (!fs.existsSync(base)) return [];
  const result: LocalPluginRead[] = [];
  // Sorted: readdir order is filesystem-dependent, and the order of plugins
  // that sync appends to the catalog must be deterministic.
  const entries = fs
    .readdirSync(base, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(base, entry.name);
    if (!isPluginDir(dir)) continue;
    result.push(readLocalPlugin(dir));
  }
  return result;
}
