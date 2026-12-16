import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as p from "@clack/prompts";
import { hasAgentPluginsManifest } from "../lib/agent-plugins.js";
import { deprecatedAgentWarning, getAdapter } from "../lib/agents.js";
import { isBuildable } from "../lib/build-targets.js";
import { type AgmkConfig, CONFIG_FILE, readConfig } from "../lib/config.js";
import {
  KEBAB_CASE_RE,
  MARKETPLACE_DIR,
  PLUGIN_MANIFEST_FILE,
} from "../lib/constants.js";
import { agmkVersion, readJson } from "../lib/fsutils.js";
import {
  findMarketplaceRoot,
  type Marketplace,
  marketplacePath,
  type PluginManifest,
  readMarketplace,
  resolveLocalPluginDir,
} from "../lib/marketplace.js";
import { detectAll, type ReportedFinding } from "../lib/repair.js";
import { relPath } from "../lib/rules/context.js";
import { error, success } from "../lib/theme.js";

export interface ValidateOptions {
  strict?: boolean;
}

export interface Validation {
  root: string;
  /**
   * Structural checks (rule "core"), the detections of every `agmk repair`
   * rule (R01…R17, nothing corrected) and the official validator ("claude").
   */
  findings: ReportedFinding[];
  /** True when `claude plugin validate` ran. */
  officialRan: boolean;
}

function core(
  severity: "error" | "warn",
  file: string,
  message: string,
): ReportedFinding {
  return {
    rule: "core",
    severity,
    file,
    message,
    fixable: "none",
    action: "manual",
  };
}

/**
 * Run `claude plugin validate` on each target. Stops at the first ENOENT (the
 * CLI is not installed): validation then relies on the local checks only.
 */
function runClaudeValidate(
  root: string,
  targets: string[],
  strict: boolean,
): { ran: boolean; findings: ReportedFinding[] } {
  const findings: ReportedFinding[] = [];
  let ran = false;
  for (const target of targets) {
    try {
      execFileSync(
        "claude",
        ["plugin", "validate", target, ...(strict ? ["--strict"] : [])],
        { stdio: "pipe" },
      );
      ran = true;
    } catch (err: unknown) {
      const e = err as { code?: string; stdout?: Buffer; stderr?: Buffer };
      if (e.code === "ENOENT") return { ran: false, findings };
      ran = true;
      const out = [e.stdout?.toString(), e.stderr?.toString()]
        .filter(Boolean)
        .join("\n")
        .trim();
      findings.push({
        rule: "claude",
        severity: "error",
        file: relPath(root, target),
        message: `claude plugin validate failed${out ? `:\n${out}` : ""}`,
        fixable: "none",
        action: "manual",
      });
    }
  }
  return { ran, findings };
}

/** Checks no repair rule covers: required fields, names, duplicates. */
function coreChecks(
  root: string,
  mp: Marketplace,
  config: AgmkConfig,
  localDirs: string[],
): ReportedFinding[] {
  const findings: ReportedFinding[] = [];
  const catalog = relPath(root, marketplacePath(root));
  if (!mp.name) {
    findings.push(core("error", catalog, "Missing required field: name"));
  } else if (!KEBAB_CASE_RE.test(mp.name)) {
    findings.push(
      core(
        "error",
        catalog,
        `Marketplace name "${mp.name}" must be kebab-case`,
      ),
    );
  }
  if (!mp.owner?.name) {
    findings.push(core("error", catalog, "Missing required field: owner.name"));
  }

  const seen = new Set<string>();
  for (const entry of mp.plugins) {
    if (!entry?.name) {
      findings.push(
        core("error", catalog, "A plugin entry is missing its name"),
      );
      continue;
    }
    const label = entry.name;
    if (!KEBAB_CASE_RE.test(label)) {
      findings.push(
        core("error", catalog, `Plugin name "${label}" must be kebab-case`),
      );
    }
    if (seen.has(label)) {
      findings.push(core("error", catalog, `Duplicate plugin name "${label}"`));
    }
    seen.add(label);
    if (entry.source === undefined) {
      findings.push(
        core("error", catalog, `Plugin "${label}" is missing source`),
      );
      continue;
    }
    const dir = resolveLocalPluginDir(root, config, entry);
    if (!dir || !fs.existsSync(dir)) continue; // remote, or R09
    localDirs.push(dir);
    const manifestPath = path.join(dir, MARKETPLACE_DIR, PLUGIN_MANIFEST_FILE);
    if (!fs.existsSync(manifestPath)) {
      // An Agent Plugins root manifest alone is a readable plugin.
      if (!hasAgentPluginsManifest(dir)) {
        findings.push(
          core(
            "error",
            relPath(root, dir),
            `Plugin "${label}" has no ${MARKETPLACE_DIR}/${PLUGIN_MANIFEST_FILE}`,
          ),
        );
      }
      continue;
    }
    let manifest: PluginManifest | undefined;
    try {
      manifest = readJson<PluginManifest>(manifestPath);
    } catch {
      continue; // R04
    }
    if (manifest?.name && manifest.name !== entry.name) {
      findings.push(
        core(
          "warn",
          relPath(root, manifestPath),
          `Catalog entry "${label}" but plugin.json declares "${manifest.name}" — run \`agmk sync\``,
        ),
      );
    }
  }

  for (const id of config.targets) {
    const warning = deprecatedAgentWarning(id);
    if (warning) findings.push(core("warn", CONFIG_FILE, warning));
    else if (!getAdapter(id)) {
      findings.push(
        core(
          "warn",
          CONFIG_FILE,
          `Unknown target agent "${id}" in ${CONFIG_FILE}.`,
        ),
      );
    }
  }
  return findings;
}

/**
 * Everything `validate` and `repair --check` check: structural checks, the
 * detection of every repair rule (no correction) and, when the Claude Code CLI
 * is installed, `claude plugin validate` on the marketplace and on each local
 * plugin (the only way to get its frontmatter checks).
 */
export function collectValidation(
  root: string,
  opts: ValidateOptions = {},
): Validation {
  const findings: ReportedFinding[] = [];
  const localDirs: string[] = [];
  let mp: Marketplace | undefined;
  let config: AgmkConfig | undefined;
  try {
    mp = readMarketplace(root);
    config = readConfig(root, mp);
  } catch {
    // Reported by R01 with its position.
  }
  if (mp && config) findings.push(...coreChecks(root, mp, config, localDirs));
  findings.push(
    ...detectAll(root, { unsafe: false, agmkVersion: agmkVersion() }),
  );
  const official = runClaudeValidate(
    root,
    [root, ...localDirs],
    opts.strict === true,
  );
  findings.push(...official.findings);
  return { root, findings, officialRan: official.ran };
}

/** One line per finding: rule, file and message, plus the fix hint. */
export function formatFinding(
  f: ReportedFinding,
  opts: { hint?: boolean } = {},
): string {
  const where = f.message.startsWith(f.file) ? "" : `${f.file}: `;
  const hint =
    opts.hint === false
      ? ""
      : f.fixable === "safe"
        ? " — fix: `agmk repair --apply`"
        : f.fixable === "unsafe"
          ? " — fix: `agmk repair --apply --unsafe`"
          : "";
  const rule = f.rule === "core" ? "" : `[${f.rule}] `;
  return `${rule}${where}${f.message}${hint}`;
}

export async function validateCommand(
  startDir: string,
  opts: ValidateOptions = {},
): Promise<void> {
  const root = findMarketplaceRoot(startDir);
  if (!root) {
    p.log.error(
      "No .claude-plugin/marketplace.json found. Run `agmk init` first.",
    );
    process.exitCode = 1;
    return;
  }

  const { findings, officialRan } = collectValidation(root, opts);

  // Informational notes (not findings).
  try {
    const mp = readMarketplace(root);
    if (mp.plugins.some((e) => typeof e?.source === "string")) {
      p.log.info(
        "Note: relative plugin sources resolve only when the marketplace is added via Git (any forge), not via a direct URL to marketplace.json.",
      );
    }
    const needBuild = readConfig(root, mp).targets.filter(isBuildable);
    if (needBuild.length > 0) {
      p.log.info(
        `Targets with a generated registry: ${needBuild.join(", ")}. ` +
          "The Claude catalog validates here; run `agmk build` to (re)generate their registries and `agmk build --check` in CI.",
      );
    }
  } catch {
    // unreadable catalog or agmk.json: reported as findings
  }
  if (officialRan) {
    if (!findings.some((f) => f.rule === "claude"))
      p.log.success("claude plugin validate: passed");
  } else {
    p.log.info(
      "Claude Code CLI not found — skipped `claude plugin validate` (install it for the official schema check).",
    );
  }

  const errors = findings.filter((f) => f.severity === "error");
  const warns = findings.filter((f) => f.severity === "warn");
  for (const f of warns) p.log.warn(formatFinding(f));
  for (const f of errors) p.log.error(formatFinding(f));

  if (errors.length > 0) {
    p.log.error(
      error(
        `Validation failed: ${errors.length} error(s), ${warns.length} warning(s).`,
      ),
    );
    process.exitCode = 1;
  } else {
    p.log.success(
      success(
        `${path.relative(process.cwd(), marketplacePath(root)) || marketplacePath(root)} is valid` +
          (warns.length ? ` (${warns.length} warning(s))` : "") +
          (officialRan ? "" : " [local checks only]"),
      ),
    );
  }
}
