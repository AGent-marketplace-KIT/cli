import fs from "node:fs";
import path from "node:path";
import * as p from "@clack/prompts";
import {
  hasAgentPluginsManifest,
  rootManifestPath,
} from "../lib/agent-plugins.js";
import {
  BUILD_GENERATORS,
  BUILD_ROOT_REGISTRY,
  type BuildContext,
  type BuildEntry,
  type GeneratedFile,
  isBuildable,
} from "../lib/build-targets.js";
import { type AgmkConfig, readConfig } from "../lib/config.js";
import { parseJson, writeFileIfChanged } from "../lib/fsutils.js";
import {
  findMarketplaceRoot,
  type Marketplace,
  type PluginEntry,
  type PluginManifest,
  readMarketplace,
  resolveLocalPluginDir,
} from "../lib/marketplace.js";
import { pluginManifestPath } from "../lib/scaffold.js";
import { indigo } from "../lib/theme.js";
import { type FileIO, nodeIO } from "../lib/vfs.js";

export interface BuildOptions {
  targets?: string;
  check?: boolean;
  quiet?: boolean;
}

function resolveTargets(
  config: AgmkConfig,
  requested: string | undefined,
): {
  ids: string[];
  unknown: string[];
} {
  if (requested) {
    const ids: string[] = [];
    const unknown: string[] = [];
    for (const t of requested
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)) {
      if (isBuildable(t)) ids.push(t);
      else unknown.push(t);
    }
    return { ids, unknown };
  }
  // Default: the buildable targets of the configuration (agmk.json).
  const ids = config.targets.filter(isBuildable);
  return { ids, unknown: [] };
}

/**
 * The manifest a mirror is derived from: `.claude-plugin/plugin.json`, else an
 * Agent Plugins root `plugin.json`, else just the catalog name (a plugin may
 * have no manifest at all: Claude Code then uses its directory name).
 */
function readBuildManifest(
  dir: string,
  entry: PluginEntry,
  io: FileIO,
): PluginManifest {
  const claude = pluginManifestPath(dir);
  if (io.exists(claude)) {
    return parseJson<PluginManifest>(io.readText(claude), claude);
  }
  if (hasAgentPluginsManifest(dir, io)) {
    const file = rootManifestPath(dir);
    const { $schema: _schema, ...rest } = parseJson<PluginManifest>(
      io.readText(file),
      file,
    );
    return rest as PluginManifest;
  }
  return { name: entry.name };
}

/** Every catalog entry, in catalog order, with its local files when it has any. */
export function readBuildEntries(
  root: string,
  mp: Marketplace,
  config: AgmkConfig,
  io: FileIO = nodeIO,
): BuildEntry[] {
  return mp.plugins.map((entry): BuildEntry => {
    const dir = resolveLocalPluginDir(root, config, entry);
    if (!dir) return { entry };
    const relDir = path.relative(root, dir).split(path.sep).join("/");
    if (!io.exists(dir)) {
      return {
        entry,
        relDir,
        error: `"${entry.name}" points to missing directory ${relDir}`,
      };
    }
    let manifest: PluginManifest;
    try {
      manifest = readBuildManifest(dir, entry, io);
    } catch (err) {
      return { entry, relDir, error: (err as Error).message };
    }
    const exists = (...parts: string[]) => io.exists(path.join(dir, ...parts));
    return {
      entry,
      relDir,
      plugin: {
        manifest,
        has: {
          skillsDir: exists("skills"),
          claudeMcp: exists(".mcp.json"),
          standardMcp: exists("mcp.json"),
          claudeHooks: exists("hooks", "hooks.json"),
          rootManifest: hasAgentPluginsManifest(dir, io),
          codexMirror: exists(".codex-plugin", "plugin.json"),
        },
      },
    };
  });
}

export interface ComputedBuild {
  files: GeneratedFile[];
  warnings: string[];
  notices: string[];
  /** Local plugins that could not be read. */
  errors: string[];
}

export function computeBuild(
  root: string,
  mp: Marketplace,
  config: AgmkConfig,
  ids: string[],
  io: FileIO = nodeIO,
): ComputedBuild {
  const entries = readBuildEntries(root, mp, config, io);
  const ctx: BuildContext = { mp, entries };
  const out: ComputedBuild = {
    files: [],
    warnings: [],
    notices: [],
    errors: entries.flatMap((b) => (b.error ? [b.error] : [])),
  };
  for (const id of ids) {
    const gen = BUILD_GENERATORS[id];
    if (!gen) continue;
    const result = gen(ctx);
    out.files.push(...result.files);
    out.warnings.push(...result.warnings);
    out.notices.push(...result.notices);
  }
  return out;
}

/**
 * Generate (or, with --check, verify) the registries of the agents that do not
 * read the Claude catalog as is. They are derived from the catalog entries, in
 * catalog order, so remote plugins are included too.
 */
export async function buildCommand(
  startDir: string,
  opts: BuildOptions = {},
): Promise<void> {
  const root = findMarketplaceRoot(startDir);
  if (!root) {
    p.log.error(
      "No .claude-plugin/marketplace.json found. Run `agmk init` first.",
    );
    process.exitCode = 1;
    return;
  }
  const mp = readMarketplace(root);
  const config = readConfig(root, mp);
  const { ids, unknown } = resolveTargets(config, opts.targets);

  if (unknown.length > 0) {
    p.log.warn(
      `Not buildable (ignored): ${unknown.join(", ")}. Buildable: ${Object.keys(BUILD_GENERATORS).join(", ")}.`,
    );
  }
  if (ids.length === 0) {
    if (!opts.quiet) {
      p.log.info(
        "No registry to build. Add codex or cursor to the targets in agmk.json, or pass `--target codex,cursor`.",
      );
    }
    return;
  }

  const { files, warnings, notices, errors } = computeBuild(
    root,
    mp,
    config,
    ids,
  );
  // Never silent: every entry left out of a registry is named, on every build.
  for (const w of warnings) p.log.warn(w);
  for (const n of notices) p.log.info(n);
  if (errors.length > 0) {
    p.log.error(
      `${errors.length} local plugin(s) could not be read (no manifest mirror generated):\n  ${errors.map((e) => `✗ ${e}`).join("\n  ")}`,
    );
    process.exitCode = 1;
  }

  if (opts.check) {
    const drift: string[] = [];
    for (const f of files) {
      const abs = path.join(root, f.relPath);
      let actual: string | undefined;
      try {
        actual = fs.readFileSync(abs, "utf8");
      } catch {
        actual = undefined;
      }
      if (actual === undefined) drift.push(`missing: ${f.relPath}`);
      else if (actual !== f.content) drift.push(`stale:   ${f.relPath}`);
    }
    if (drift.length > 0) {
      p.log.error(
        `Generated registries out of date (${ids.join(", ")}):\n  ${drift.join("\n  ")}\n` +
          "Run `agmk build` to regenerate.",
      );
      process.exitCode = 1;
    } else if (!opts.quiet) {
      p.log.success(`Generated registries up to date (${ids.join(", ")}).`);
    }
    return;
  }

  let written = 0;
  for (const f of files) {
    if (writeFileIfChanged(path.join(root, f.relPath), f.content)) written++;
  }
  if (!opts.quiet) {
    const registries = ids
      .map((id) => BUILD_ROOT_REGISTRY[id])
      .filter(Boolean)
      .join(", ");
    p.log.success(
      `Built ${files.length} file(s) for ${indigo(ids.join(", "))} (${written} changed).\n` +
        `Registries: ${registries}\n` +
        "Commit the generated files so consumers can install from these agents.",
    );
  }
}

/**
 * Refresh only the targets whose root registry already exists on disk.
 * Called by `sync` so that, once a user has opted into a target via `agmk build`,
 * the generated registries never drift as plugins are added or bumped.
 */
export function refreshBuiltTargets(
  root: string,
  mp: Marketplace,
): { ids: string[]; written: string[] } {
  const config = readConfig(root, mp);
  const built = config.targets
    .filter(isBuildable)
    // biome-ignore lint/style/noNonNullAssertion: isBuildable guarantees the registry entry exists
    .filter((id) => fs.existsSync(path.join(root, BUILD_ROOT_REGISTRY[id]!)));
  if (built.length === 0) return { ids: [], written: [] };
  // Warnings and unreadable plugins are reported by `build` and `sync`.
  const { files } = computeBuild(root, mp, config, built);
  const written: string[] = [];
  for (const f of files) {
    const abs = path.join(root, f.relPath);
    if (writeFileIfChanged(abs, f.content)) written.push(abs);
  }
  return { ids: built, written };
}
