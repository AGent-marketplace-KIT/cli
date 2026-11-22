import fs from "node:fs";
import path from "node:path";
import * as p from "@clack/prompts";
import {
  type BuildContext,
  type GeneratedFile,
  isTier2Buildable,
  TIER2_GENERATORS,
  TIER2_ROOT_REGISTRY,
} from "../lib/build-targets.js";
import { type AgmkConfig, readConfig } from "../lib/config.js";
import { writeFileIfChanged } from "../lib/fsutils.js";
import {
  findMarketplaceRoot,
  isPluginError,
  type LocalPlugin,
  type LocalPluginError,
  type Marketplace,
  readMarketplace,
  scanLocalPlugins,
} from "../lib/marketplace.js";
import { indigo } from "../lib/theme.js";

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
      if (isTier2Buildable(t)) ids.push(t);
      else unknown.push(t);
    }
    return { ids, unknown };
  }
  // Default: the tier-2 targets of the configuration (agmk.json).
  const ids = config.targets.filter(isTier2Buildable);
  return { ids, unknown: [] };
}

interface ComputedFiles {
  files: GeneratedFile[];
  /** Plugins skipped because their manifest could not be read. */
  errors: LocalPluginError[];
}

function computeFiles(
  root: string,
  mp: Marketplace,
  config: AgmkConfig,
  ids: string[],
): ComputedFiles {
  const reads = scanLocalPlugins(root, config);
  const plugins = reads.filter((r): r is LocalPlugin => !isPluginError(r));
  const errors = reads.filter(isPluginError);
  const ctx: BuildContext = { mp, config, plugins };
  const files: GeneratedFile[] = [];
  for (const id of ids) {
    const gen = TIER2_GENERATORS[id];
    if (gen) files.push(...gen(ctx));
  }
  return { files, errors };
}

function reportErrors(errors: LocalPluginError[]): void {
  if (errors.length === 0) return;
  p.log.error(
    `${errors.length} plugin(s) skipped, manifest unreadable:\n  ${errors.map((e) => `✗ ${e.dirName}: ${e.error}`).join("\n  ")}`,
  );
  process.exitCode = 1;
}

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
      `Not tier-2 buildable (ignored): ${unknown.join(", ")}. Buildable: ${Object.keys(TIER2_GENERATORS).join(", ")}.`,
    );
  }
  if (ids.length === 0) {
    if (!opts.quiet) {
      p.log.info(
        "No tier-2 targets to build. Add one with `agmk init --agents …` (codex, cursor) or pass `--target codex,cursor`.",
      );
    }
    return;
  }

  const { files, errors } = computeFiles(root, mp, config, ids);
  reportErrors(errors);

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
        `Tier-2 artifacts out of date (${ids.join(", ")}):\n  ${drift.join("\n  ")}\n` +
          "Run `agmk build` to regenerate.",
      );
      process.exitCode = 1;
    } else if (!opts.quiet) {
      p.log.success(`Tier-2 artifacts up to date (${ids.join(", ")}).`);
    }
    return;
  }

  // Write.
  for (const f of files) {
    const abs = path.join(root, f.relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.content);
  }
  if (!opts.quiet) {
    const registries = ids
      .map((id) => TIER2_ROOT_REGISTRY[id])
      .filter(Boolean)
      .join(", ");
    p.log.success(
      `Built ${files.length} file(s) for ${indigo(ids.join(", "))}.\n` +
        `Registries: ${registries}\n` +
        "Commit the generated files so consumers can install from these agents.",
    );
  }
}

/**
 * Refresh only the tier-2 targets whose root registry already exists on disk.
 * Called by `sync` so that, once a user has opted into a target via `agmk build`,
 * the generated registries never drift as plugins are added or bumped.
 */
export function refreshBuiltTargets(
  root: string,
  mp: Marketplace,
): { ids: string[]; written: string[] } {
  const config = readConfig(root, mp);
  const built = config.targets
    .filter(isTier2Buildable)
    // biome-ignore lint/style/noNonNullAssertion: isTier2Buildable guarantees the registry entry exists
    .filter((id) => fs.existsSync(path.join(root, TIER2_ROOT_REGISTRY[id]!)));
  if (built.length === 0) return { ids: [], written: [] };
  // Unreadable manifests are reported by the caller (sync).
  const { files } = computeFiles(root, mp, config, built);
  const written: string[] = [];
  for (const f of files) {
    const abs = path.join(root, f.relPath);
    if (writeFileIfChanged(abs, f.content)) written.push(abs);
  }
  return { ids: built, written };
}
