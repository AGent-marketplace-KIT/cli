import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as p from "@clack/prompts";
import { hasAgentPluginsManifest } from "../lib/agent-plugins.js";
import { deprecatedAgentWarning, getAdapter } from "../lib/agents.js";
import { isBuildable } from "../lib/build-targets.js";
import {
  type AgmkConfig,
  CONFIG_FILE,
  legacyConfigKeys,
  readConfig,
} from "../lib/config.js";
import {
  isValidEmail,
  MARKETPLACE_DIR,
  marketplaceNameError,
  PLUGIN_MANIFEST_FILE,
  pluginNameError,
} from "../lib/constants.js";
import { readJson } from "../lib/fsutils.js";
import {
  findMarketplaceRoot,
  type Marketplace,
  marketplacePath,
  type PluginManifest,
  readMarketplace,
  resolveLocalPluginDir,
} from "../lib/marketplace.js";
import { checkPluginFiles } from "../lib/plugin-checks.js";
import { error, success } from "../lib/theme.js";

interface Finding {
  level: "error" | "warn";
  message: string;
}

export interface ValidateOptions {
  strict?: boolean;
}

/**
 * Run `claude plugin validate` on each target. Stops at the first ENOENT (the
 * CLI is not installed): validation then relies on the local checks only.
 */
function runClaudeValidate(
  targets: string[],
  strict: boolean,
): { ran: boolean; findings: Finding[] } {
  const findings: Finding[] = [];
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
      if (e.code === "ENOENT") {
        p.log.info(
          "Claude Code CLI not found — skipped `claude plugin validate` (install it for the official schema check).",
        );
        return { ran: false, findings };
      }
      ran = true;
      const out = [e.stdout?.toString(), e.stderr?.toString()]
        .filter(Boolean)
        .join("\n")
        .trim();
      findings.push({
        level: "error",
        message: `claude plugin validate ${path.relative(process.cwd(), target) || "."} failed${out ? `:\n${out}` : ""}`,
      });
    }
  }
  if (ran && findings.length === 0) {
    p.log.success(
      `claude plugin validate: passed (marketplace and ${targets.length - 1} local plugin(s))`,
    );
  }
  return { ran, findings };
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

  const findings: Finding[] = [];
  const localPluginDirs: string[] = [];
  let mp: Marketplace | undefined;
  let config: AgmkConfig | undefined;

  // 1. JSON parses (errors carry the path, line and column)
  try {
    mp = readMarketplace(root);
  } catch (err) {
    findings.push({ level: "error", message: (err as Error).message });
  }
  try {
    config = readConfig(root, mp);
  } catch (err) {
    findings.push({ level: "error", message: (err as Error).message });
  }

  if (mp && config) {
    // 2. Required fields and naming rules
    if (!mp.name) {
      findings.push({
        level: "error",
        message: "Missing required field: name",
      });
    } else {
      const nameError = marketplaceNameError(mp.name);
      if (nameError) {
        findings.push({
          level: "error",
          message: `Marketplace name ${nameError}`,
        });
      }
    }
    if (!mp.owner?.name) {
      findings.push({
        level: "error",
        message: "Missing required field: owner.name",
      });
    }
    // Copilot rejects the whole marketplace when owner.email is invalid.
    if (mp.owner?.email !== undefined && !isValidEmail(mp.owner.email)) {
      findings.push({
        level: "error",
        message: `owner.email "${mp.owner.email}" is not a valid email address (Copilot rejects the whole marketplace)`,
      });
    }
    if (!Array.isArray(mp.plugins)) {
      findings.push({ level: "error", message: "plugins must be an array" });
    }

    // 3. Per-plugin checks
    const seen = new Set<string>();
    for (const entry of mp.plugins ?? []) {
      const label = entry.name ?? "<unnamed>";
      if (!entry.name) {
        findings.push({
          level: "error",
          message: "A plugin entry is missing its name",
        });
        continue;
      }
      const pluginError = pluginNameError(entry.name);
      if (pluginError) {
        findings.push({
          level: "error",
          message: `Plugin name ${pluginError}`,
        });
      }
      if (seen.has(entry.name)) {
        findings.push({
          level: "error",
          message: `Duplicate plugin name "${label}"`,
        });
      }
      seen.add(entry.name);
      if (entry.source === undefined) {
        findings.push({
          level: "error",
          message: `Plugin "${label}" is missing source`,
        });
        continue;
      }

      const localDir = resolveLocalPluginDir(root, config, entry);
      if (localDir) {
        if (!fs.existsSync(localDir)) {
          findings.push({
            level: "error",
            message: `Plugin "${label}" source resolves to missing directory ${path.relative(root, localDir)}`,
          });
        } else {
          localPluginDirs.push(localDir);
          const manifestPath = path.join(
            localDir,
            MARKETPLACE_DIR,
            PLUGIN_MANIFEST_FILE,
          );
          let claudeManifest: PluginManifest | undefined;
          if (!fs.existsSync(manifestPath)) {
            // An Agent Plugins root manifest alone is a readable plugin.
            if (!hasAgentPluginsManifest(localDir)) {
              findings.push({
                level: "error",
                message: `Plugin "${label}" has no ${MARKETPLACE_DIR}/${PLUGIN_MANIFEST_FILE}`,
              });
            }
          } else {
            try {
              const manifest = readJson<PluginManifest>(manifestPath);
              claudeManifest = manifest;
              const authorEmail = manifest.author?.email;
              if (authorEmail !== undefined && !isValidEmail(authorEmail)) {
                findings.push({
                  level: "warn",
                  message: `Plugin "${label}": author.email "${authorEmail}" is not a valid email address`,
                });
              }
              if (manifest.name && manifest.name !== entry.name) {
                findings.push({
                  level: "warn",
                  message: `Catalog entry "${label}" but plugin.json declares "${manifest.name}" — run \`agmk sync\``,
                });
              }
              if (
                manifest.version &&
                entry.version &&
                manifest.version !== entry.version
              ) {
                findings.push({
                  level: "warn",
                  message: `Version drift for "${label}": catalog ${entry.version} vs plugin.json ${manifest.version} — run \`agmk sync\``,
                });
              }
            } catch (err) {
              findings.push({
                level: "error",
                message: `Plugin "${label}": ${(err as Error).message}`,
              });
            }
          }
          // Offline checks of the plugin's files: Agent Plugins manifest and
          // mcp.json (embedded schemas), frontmatters, skills, hook scripts.
          for (const check of checkPluginFiles(localDir, claudeManifest)) {
            findings.push({
              level: check.level,
              message: `Plugin "${label}": ${check.message}`,
            });
          }
        }
      }
    }

    // 3b. Copilot prefixes metadata.pluginRoot to every source, so with `./`
    // sources it looks for plugins/plugins/<name> and the install fails.
    const stringSources = (mp.plugins ?? [])
      .map((e) => e.source)
      .filter((src): src is string => typeof src === "string");
    const legacy = legacyConfigKeys(mp);
    if (
      legacy.includes("pluginRoot") &&
      stringSources.every((src) => src.startsWith("./"))
    ) {
      findings.push({
        level: "warn",
        message:
          "metadata.pluginRoot is prefixed by Copilot to every source; remove it if your sources start with `./` (`agmk repair --apply` does it).",
      });
    } else if (legacy.includes("pluginRoot")) {
      findings.push({
        level: "warn",
        message: `metadata.pluginRoot is an agmk setting stored in the catalog (legacy location): it belongs in ${CONFIG_FILE}. Run \`agmk repair --apply\` to convert bare-name sources to \`./\` paths and move it.`,
      });
    }
    if (legacy.includes("targets")) {
      findings.push({
        level: "warn",
        message: `metadata.targets is an agmk setting stored in the catalog (legacy location, rejected by \`claude plugin validate --strict\`): it belongs in ${CONFIG_FILE}. Run \`agmk repair --apply\` to move it.`,
      });
    }

    // 4. Distribution footgun: relative sources only resolve for Git-based
    // distribution (the nominal case) — informational, not a warning.
    const hasRelative = (mp.plugins ?? []).some(
      (e) => typeof e.source === "string",
    );
    if (hasRelative) {
      p.log.info(
        "Note: relative plugin sources resolve only when the marketplace is added via Git (any forge), not via a direct URL to marketplace.json.",
      );
    }
  }

  // 4b. Targets with a generated registry, and deprecated agent ids.
  if (config) {
    for (const id of config.targets) {
      const warning = deprecatedAgentWarning(id);
      if (warning) findings.push({ level: "warn", message: warning });
      else if (!getAdapter(id)) {
        findings.push({
          level: "warn",
          message: `Unknown target agent "${id}" in ${CONFIG_FILE}.`,
        });
      }
    }
    const needBuild = config.targets.filter(isBuildable);
    if (needBuild.length > 0) {
      p.log.info(
        `Targets with a generated registry: ${needBuild.join(", ")}. ` +
          "The Claude catalog validates here; run `agmk build` to (re)generate their registries and `agmk build --check` in CI.",
      );
    }
  }

  // 5. Delegate to the official validator when available: the marketplace
  //    (which also checks each local plugin.json), then each local plugin (the
  //    only way to get its frontmatter checks).
  const official = runClaudeValidate(
    [root, ...localPluginDirs],
    opts.strict === true,
  );
  findings.push(...official.findings);
  const officialRan = official.ran;

  const errors = findings.filter((f) => f.level === "error");
  const warns = findings.filter((f) => f.level === "warn");
  for (const f of warns) p.log.warn(f.message);
  for (const f of errors) p.log.error(f.message);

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
