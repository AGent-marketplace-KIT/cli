import fs from "node:fs";
import path from "node:path";
import { DEFAULT_AGENTS } from "./agents.js";
import { DEFAULT_PLUGIN_ROOT } from "./constants.js";
import { displayPath, parseJson, UserError, writeJson } from "./fsutils.js";
import type { Marketplace } from "./marketplace.js";

/**
 * agmk's own settings, kept out of the catalog: clients validate
 * `.claude-plugin/marketplace.json` (`claude plugin validate --strict` rejects
 * unknown keys such as `metadata.targets`, and Copilot prefixes
 * `metadata.pluginRoot` to every source), so agmk-only settings live in
 * `agmk.json` at the marketplace root.
 */
export const CONFIG_FILE = "agmk.json";

export interface AgmkConfig {
  /** Where local plugins live, relative to the marketplace root. */
  pluginRoot: string;
  /** Target agent ids. */
  targets: string[];
}

/** Keys still read from their pre-0.11 location in the catalog's metadata. */
export type LegacyConfigKey = "pluginRoot" | "targets";

export function configPath(root: string): string {
  return path.join(root, CONFIG_FILE);
}

export type ConfigFile = Partial<AgmkConfig> & Record<string, unknown>;

/** The raw content of agmk.json (an empty object when the file is absent). */
export function readConfigFile(root: string): ConfigFile {
  const file = configPath(root);
  if (!fs.existsSync(file)) return {};
  return parseConfigText(fs.readFileSync(file, "utf8"), file);
}

/** Parse and type-check agmk.json content read from `file`. */
export function parseConfigText(text: string, file: string): ConfigFile {
  const raw = parseJson<unknown>(text, file);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new UserError(`${displayPath(file)}: must contain a JSON object`);
  }
  const data = raw as Record<string, unknown>;
  if (data.pluginRoot !== undefined && typeof data.pluginRoot !== "string") {
    throw new UserError(`${displayPath(file)}: "pluginRoot" must be a string`);
  }
  if (
    data.targets !== undefined &&
    (!Array.isArray(data.targets) ||
      data.targets.some((t) => typeof t !== "string"))
  ) {
    throw new UserError(
      `${displayPath(file)}: "targets" must be an array of agent ids`,
    );
  }
  return data as Partial<AgmkConfig> & Record<string, unknown>;
}

/**
 * Effective settings. Each key is read from agmk.json first, then from its
 * legacy location in the catalog (`metadata.pluginRoot`, `metadata.targets`,
 * as written by agmk ≤ 0.10), then defaults to `./plugins` and the default
 * agents. Writing only ever goes to agmk.json (`writeConfig`).
 */
export function readConfig(root: string, mp?: Marketplace): AgmkConfig {
  return effectiveConfig(readConfigFile(root), mp);
}

/** Effective settings from agmk.json content and the catalog's legacy keys. */
export function effectiveConfig(
  file: ConfigFile,
  mp?: Marketplace,
): AgmkConfig {
  const legacyTargets = mp?.metadata?.targets;
  return {
    pluginRoot:
      file.pluginRoot ??
      (typeof mp?.metadata?.pluginRoot === "string"
        ? mp.metadata.pluginRoot
        : undefined) ??
      DEFAULT_PLUGIN_ROOT,
    targets: [
      ...(file.targets ??
        (Array.isArray(legacyTargets) ? legacyTargets : undefined) ??
        DEFAULT_AGENTS),
    ],
  };
}

/** Merge `patch` into agmk.json (created if missing; other keys kept). */
export function writeConfig(root: string, patch: Partial<AgmkConfig>): void {
  const current = readConfigFile(root);
  writeJson(configPath(root), { ...current, ...patch });
}

/**
 * agmk settings still stored in the catalog's metadata (agmk ≤ 0.10). They are
 * honored when agmk.json does not set them, and moved by `agmk repair`.
 */
export function legacyConfigKeys(mp: Marketplace): LegacyConfigKey[] {
  const keys: LegacyConfigKey[] = [];
  if (mp.metadata?.pluginRoot !== undefined) keys.push("pluginRoot");
  if (mp.metadata?.targets !== undefined) keys.push("targets");
  return keys;
}
