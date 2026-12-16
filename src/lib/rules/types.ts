import type { AgmkConfig, ConfigFile } from "../config.js";
import type { Marketplace, PluginManifest } from "../marketplace.js";
import type { VirtualFs } from "../vfs.js";

/**
 * `agmk repair` rules: deterministic detections and corrections (no network,
 * no LLM). Each rule detects over a RepairContext; a fixable finding is
 * corrected by writing into the context's VirtualFs, which every later rule
 * reads, and which `--apply` flushes to disk at the end.
 */

export type Severity = "error" | "warn";
export type Fixable = "safe" | "unsafe" | "none";

export interface RepairOptions {
  /** Allow the corrections marked "to confirm" (R09, R11). */
  unsafe: boolean;
  /** Agent Plugins version to generate (R14 is active only when set). */
  spec?: string;
  /** Exact version of the running agmk (R07). */
  agmkVersion: string;
}

/** A local plugin directory, read through the context's VirtualFs. */
export interface RepairPlugin {
  /** Absolute directory. */
  dir: string;
  /** Directory relative to the marketplace root, POSIX. */
  rel: string;
  /** Catalog entry name, else manifest name, else directory name. */
  name: string;
  /** Found by scanning the plugin root (what `sync` reconciles). */
  inPluginRoot: boolean;
  /** Absolute path of `.claude-plugin/plugin.json`. */
  claudePath: string;
  /** Parsed Claude manifest (undefined when absent or unparseable). */
  claude?: PluginManifest;
  /** Raw text of a Claude manifest that does not parse. */
  claudeText?: string;
  /** Why the Claude manifest does not parse (path, line, column). */
  claudeError?: string;
  /** Parsed root `plugin.json`, when present and parseable. */
  root?: Record<string, unknown>;
}

export interface RepairContext {
  root: string;
  fs: VirtualFs;
  options: RepairOptions;
  catalogPath: string;
  catalogText?: string;
  /** Undefined when the catalog does not parse (R01). */
  mp?: Marketplace;
  catalogError?: string;
  configText?: string;
  configFile: ConfigFile;
  configError?: string;
  config: AgmkConfig;
  plugins: RepairPlugin[];
}

export interface Finding {
  rule: string;
  severity: Severity;
  /** File concerned, relative to the marketplace root (POSIX). */
  file: string;
  message: string;
  fixable: Fixable;
  /** Rule-private data the fix needs. */
  data?: unknown;
  before?: string;
  after?: string;
}

export interface Rule {
  id: string;
  title: string;
  detect(ctx: RepairContext): Finding[];
  /**
   * Correct one finding by writing into `ctx.fs`. Must re-read what it edits
   * from `ctx.fs` (an earlier fix of the same rule may have changed it) and
   * be idempotent.
   */
  fix?(ctx: RepairContext, finding: Finding): void;
}
