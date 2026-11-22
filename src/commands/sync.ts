import fs from "node:fs";
import path from "node:path";
import * as p from "@clack/prompts";
import { syncRootManifest } from "../lib/agent-plugins.js";
import { readConfig } from "../lib/config.js";
import {
  PLUGINS_END,
  PLUGINS_START,
  renderAgentsPluginList,
  renderPluginTable,
  replaceBetweenMarkers,
} from "../lib/docs.js";
import {
  findMarketplaceRoot,
  isPluginError,
  type LocalPluginError,
  marketplacePath,
  readMarketplace,
  resolveLocalPluginDir,
  scanLocalPlugins,
  writeMarketplaceIfChanged,
} from "../lib/marketplace.js";
import { refreshBuiltTargets } from "./build.js";

export interface SyncOptions {
  quiet?: boolean;
}

export interface SyncResult {
  /** Absolute paths of the files this run wrote. */
  written: string[];
  /** Plugins whose manifest could not be read; they were skipped. */
  errors: LocalPluginError[];
}

/**
 * Re-inject the plugin list between agmk markers in a doc file, if present.
 * No-op when the file or the markers are missing. Returns true when written.
 */
function refreshMarkedDoc(
  root: string,
  relPath: string,
  body: string,
  label: string,
  changes: string[],
): boolean {
  const abs = path.join(root, relPath);
  if (!fs.existsSync(abs)) return false;
  const content = fs.readFileSync(abs, "utf8");
  const updated = replaceBetweenMarkers(
    content,
    PLUGINS_START,
    PLUGINS_END,
    body,
  );
  if (updated !== undefined && updated !== content) {
    fs.writeFileSync(abs, updated);
    changes.push(`~ refreshed ${label}`);
    return true;
  }
  return false;
}

/**
 * Reconcile marketplace.json with the plugins on disk.
 * Source of truth: each plugin's .claude-plugin/plugin.json.
 * - Adds catalog entries for plugin directories not yet listed (at the end:
 *   the existing order is kept, clients display it as is)
 * - Updates version/description/author drifted from the manifest
 * - Warns about catalog entries whose local source no longer exists
 *   (remote sources — github/url/git-subdir/npm — are left untouched)
 * - Reports plugins whose manifest cannot be read, skips them and goes on
 * - Regenerates the plugin table in README.md between agmk markers
 * Only files whose content changes are written; they are returned.
 */
export async function syncCommand(
  startDir: string,
  opts: SyncOptions = {},
): Promise<SyncResult | undefined> {
  const root = findMarketplaceRoot(startDir);
  if (!root) {
    p.log.error(
      "No .claude-plugin/marketplace.json found. Run `agmk init` first.",
    );
    process.exitCode = 1;
    return undefined;
  }

  const mp = readMarketplace(root);
  const config = readConfig(root, mp);
  const reads = scanLocalPlugins(root, config);
  const errors = reads.filter(isPluginError);
  const changes: string[] = [];
  const written: string[] = [];

  for (const local of reads) {
    if (isPluginError(local)) continue;
    const manifest = local.manifest;
    const entryName = manifest.name || local.dirName;

    // Keep an existing Agent Plugins root manifest mirrored from the Claude
    // manifest (never created here: portability is the author's choice).
    if (!local.rootOnly && syncRootManifest(local.dir, manifest)) {
      written.push(path.join(local.dir, "plugin.json"));
      changes.push(`~ refreshed plugin.json (Agent Plugins) of "${entryName}"`);
    }
    let entry = mp.plugins.find((e) => e.name === entryName);

    if (!entry) {
      // `./` paths are the only form every client resolves the same way
      // (Copilot prefixes pluginRoot to all sources).
      entry = {
        name: entryName,
        source: `./${path.relative(root, local.dir).split(path.sep).join("/")}`,
      };
      mp.plugins.push(entry);
      changes.push(`+ added "${entryName}" to the catalog`);
    }

    for (const field of [
      "version",
      "description",
      "author",
      "keywords",
      "homepage",
    ] as const) {
      const value = manifest[field];
      if (
        value !== undefined &&
        JSON.stringify(entry[field]) !== JSON.stringify(value)
      ) {
        entry[field] = value as never;
        changes.push(`~ updated ${field} of "${entryName}"`);
      }
    }
  }

  // Orphan detection for local sources only.
  for (const entry of mp.plugins) {
    const dir = resolveLocalPluginDir(root, config, entry);
    if (dir && !fs.existsSync(dir)) {
      changes.push(
        `! "${entry.name}" points to missing directory ${path.relative(root, dir)} — remove the entry or restore the plugin`,
      );
    }
  }

  if (writeMarketplaceIfChanged(root, mp)) written.push(marketplacePath(root));

  // Keep already-built tier-2 registries (codex/cursor) fresh.
  const refreshed = refreshBuiltTargets(root, mp);
  if (refreshed.written.length > 0) {
    for (const id of refreshed.ids)
      changes.push(`~ refreshed ${id} tier-2 artifacts`);
  }
  written.push(...refreshed.written);

  // Auto-maintained plugin lists between agmk markers.
  if (
    refreshMarkedDoc(
      root,
      "README.md",
      renderPluginTable(mp.plugins),
      "plugin list in README.md",
      changes,
    )
  )
    written.push(path.join(root, "README.md"));
  if (
    refreshMarkedDoc(
      root,
      "AGENTS.md",
      renderAgentsPluginList(mp.plugins),
      "plugin list in AGENTS.md",
      changes,
    )
  )
    written.push(path.join(root, "AGENTS.md"));

  const errorLines = errors.map((e) => `✗ skipped ${e.dirName}: ${e.error}`);
  if (opts.quiet) {
    // Called from add/bump: report unreadable plugins, the caller owns the
    // exit code.
    if (errorLines.length > 0) p.log.warn(errorLines.join("\n"));
  } else {
    if (changes.length === 0 && errors.length === 0) {
      p.log.success("Catalog already in sync.");
    } else if (changes.length > 0) {
      p.log.success(`Sync complete:\n  ${changes.join("\n  ")}`);
    }
    if (errorLines.length > 0) {
      p.log.error(
        `${errors.length} plugin(s) skipped, manifest unreadable:\n  ${errorLines.join("\n  ")}`,
      );
    }
    if (errors.length > 0 || changes.some((c) => c.startsWith("!")))
      process.exitCode = 1;
  }
  return { written, errors };
}
