import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import {
  AP_MCP_FILE,
  AP_VERSION,
  agentPluginsVersion,
  isAgentPluginsSchema,
  nonPortableReasons,
  rootManifestPath,
  validateMcpData,
  validateRootManifestData,
} from "./agent-plugins.js";
import { displayPath, readJson } from "./fsutils.js";
import type { PluginManifest } from "./marketplace.js";

/**
 * Offline checks of one local plugin's files. Pure reads (no writes, no
 * network): `agmk validate` reports them and `agmk repair` builds its rules on
 * the same functions.
 */
export interface PluginCheck {
  level: "error" | "warn";
  /** Absolute path of the file concerned. */
  file: string;
  message: string;
}

/** Max length of a skill description (Agent Skills specification). */
export const MAX_SKILL_DESCRIPTION = 1024;

// ---------------------------------------------------------------------------
// Frontmatters
// ---------------------------------------------------------------------------

export const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/;

export type FrontmatterRead =
  | { status: "none" }
  | { status: "ok"; data: Record<string, unknown> }
  | { status: "error"; message: string };

/** Parse a Markdown frontmatter with the strict YAML parser. */
export function parseFrontmatter(md: string): FrontmatterRead {
  const m = md.match(FRONTMATTER_RE);
  if (!m) return { status: "none" };
  try {
    const data = YAML.parse(m[1] as string, { strict: true }) as unknown;
    if (data === null || data === undefined) return { status: "ok", data: {} };
    if (typeof data !== "object" || Array.isArray(data)) {
      return { status: "error", message: "frontmatter is not a key/value map" };
    }
    return { status: "ok", data: data as Record<string, unknown> };
  } catch (err) {
    return {
      status: "error",
      message: ((err as Error).message ?? String(err)).split("\n")[0] as string,
    };
  }
}

function listDir(dir: string): fs.Dirent[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } catch {
    return [];
  }
}

/** `skills/<name>/SKILL.md` files of a plugin, as `[skillDirName, path]`. */
export function skillFiles(pluginDir: string): [string, string][] {
  const out: [string, string][] = [];
  for (const d of listDir(path.join(pluginDir, "skills"))) {
    if (!d.isDirectory()) continue;
    const file = path.join(pluginDir, "skills", d.name, "SKILL.md");
    if (fs.existsSync(file)) out.push([d.name, file]);
  }
  return out;
}

/** Markdown files whose frontmatter a client parses: skills, agents, commands. */
export function frontmatterFiles(pluginDir: string): string[] {
  const out = skillFiles(pluginDir).map(([, file]) => file);
  for (const sub of ["agents", "commands"]) {
    for (const d of listDir(path.join(pluginDir, sub))) {
      if (d.isFile() && d.name.endsWith(".md"))
        out.push(path.join(pluginDir, sub, d.name));
    }
  }
  return out;
}

/** Frontmatters that a strict YAML parser rejects. */
export function checkFrontmatters(pluginDir: string): PluginCheck[] {
  const checks: PluginCheck[] = [];
  for (const file of frontmatterFiles(pluginDir)) {
    const fm = parseFrontmatter(fs.readFileSync(file, "utf8"));
    if (fm.status === "error") {
      checks.push({
        level: "error",
        file,
        message: `${displayPath(file)}: invalid YAML frontmatter (${fm.message})`,
      });
    }
  }
  return checks;
}

/**
 * Agent Skills rules: `name` equals the skill directory, `description` is
 * present and at most 1 024 characters. Frontmatters that do not parse are
 * left to `checkFrontmatters`.
 */
export function checkSkills(pluginDir: string): PluginCheck[] {
  const checks: PluginCheck[] = [];
  for (const [dirName, file] of skillFiles(pluginDir)) {
    const fm = parseFrontmatter(fs.readFileSync(file, "utf8"));
    if (fm.status === "error") continue;
    if (fm.status === "none") {
      checks.push({
        level: "error",
        file,
        message: `${displayPath(file)}: no frontmatter (a skill needs a name and a description)`,
      });
      continue;
    }
    const { name, description } = fm.data;
    if (name !== dirName) {
      checks.push({
        level: "warn",
        file,
        message: `${displayPath(file)}: name ${name === undefined ? "is missing" : `"${String(name)}"`} but the skill directory is "${dirName}" (Agent Skills clients skip a skill whose name differs from its directory)`,
      });
    }
    if (typeof description !== "string" || description.trim() === "") {
      checks.push({
        level: "error",
        file,
        message: `${displayPath(file)}: description is missing (clients use it to decide when to load the skill)`,
      });
    } else if (description.length > MAX_SKILL_DESCRIPTION) {
      checks.push({
        level: "error",
        file,
        message: `${displayPath(file)}: description is ${description.length} characters long (max ${MAX_SKILL_DESCRIPTION})`,
      });
    }
  }
  return checks;
}

// ---------------------------------------------------------------------------
// Agent Plugins manifest and MCP configuration
// ---------------------------------------------------------------------------

function readJsonCheck(
  file: string,
  checks: PluginCheck[],
): Record<string, unknown> | undefined {
  try {
    const data = readJson<unknown>(file);
    if (data && typeof data === "object" && !Array.isArray(data))
      return data as Record<string, unknown>;
    checks.push({
      level: "error",
      file,
      message: `${displayPath(file)}: must contain a JSON object`,
    });
  } catch (err) {
    checks.push({ level: "error", file, message: (err as Error).message });
  }
  return undefined;
}

/**
 * Root `plugin.json` and `mcp.json` checks (Agent Plugins 1.0.0, validated
 * with the embedded schemas):
 * - root manifest without an Agent Plugins `$schema`: warning (Copilot and
 *   VS Code read it as a legacy Copilot manifest);
 * - unsupported Agent Plugins version: error;
 * - schema violations: errors, except unknown top-level fields (warnings);
 * - non-portable plugin with an Agent Plugins manifest: warning (Copilot then
 *   loads only skills/ and mcp.json);
 * - `mcp.json`: schema violations and a version different from `plugin.json`
 *   (§10.1) are errors.
 */
export function checkAgentPlugins(
  pluginDir: string,
  claudeManifest: PluginManifest | undefined,
): PluginCheck[] {
  const checks: PluginCheck[] = [];
  const rootFile = rootManifestPath(pluginDir);
  let rootVersion: string | undefined;
  if (fs.existsSync(rootFile)) {
    const data = readJsonCheck(rootFile, checks);
    if (data) {
      const shown = displayPath(rootFile);
      if (!isAgentPluginsSchema(data.$schema)) {
        checks.push({
          level: "warn",
          file: rootFile,
          message: `${shown}: no Agent Plugins $schema — Copilot and VS Code will read it as a legacy Copilot manifest. Add "$schema": "https://agent-plugins.org/schemas/${AP_VERSION}/plugin.schema.json" if it is meant to be portable.`,
        });
      } else {
        rootVersion = agentPluginsVersion(data.$schema);
        if (rootVersion !== AP_VERSION) {
          checks.push({
            level: "error",
            file: rootFile,
            message: `${shown}: unsupported Agent Plugins version ${rootVersion} (agmk validates ${AP_VERSION})`,
          });
        } else {
          for (const problem of validateRootManifestData(data)) {
            checks.push({
              level: problem.level,
              file: rootFile,
              message: `${shown}: ${problem.message}`,
            });
          }
          const reasons = nonPortableReasons(pluginDir, claudeManifest);
          if (reasons.length > 0) {
            checks.push({
              level: "warn",
              file: rootFile,
              message: `${shown}: the plugin is not portable (${reasons.join(", ")}), yet it has an Agent Plugins manifest: Copilot will not load its commands, agents and hooks.`,
            });
          }
        }
      }
    }
  }

  const mcpFile = path.join(pluginDir, AP_MCP_FILE);
  if (fs.existsSync(mcpFile)) {
    const data = readJsonCheck(mcpFile, checks);
    if (data) {
      const shown = displayPath(mcpFile);
      const mcpVersion = agentPluginsVersion(data.$schema);
      if (mcpVersion !== undefined && mcpVersion !== AP_VERSION) {
        checks.push({
          level: "error",
          file: mcpFile,
          message: `${shown}: unsupported Agent Plugins version ${mcpVersion} (agmk validates ${AP_VERSION})`,
        });
      } else {
        for (const problem of validateMcpData(data)) {
          checks.push({
            level: "error",
            file: mcpFile,
            message: `${shown}: ${problem.message}`,
          });
        }
      }
      if (
        rootVersion !== undefined &&
        mcpVersion !== undefined &&
        mcpVersion !== rootVersion
      ) {
        checks.push({
          level: "error",
          file: mcpFile,
          message: `${shown}: Agent Plugins version ${mcpVersion} differs from plugin.json (${rootVersion}); clients then disable its MCP servers (§10.1)`,
        });
      }
    }
  }
  return checks;
}

// ---------------------------------------------------------------------------
// Hook scripts
// ---------------------------------------------------------------------------

/**
 * A hook command that runs a plugin file directly, with or without quotes:
 * `${CLAUDE_PLUGIN_ROOT}/x.sh`, `"${CLAUDE_PLUGIN_ROOT}"/x.sh`,
 * `"${CLAUDE_PLUGIN_ROOT}/x.sh"`. Commands run through an interpreter
 * (`bash …/x.sh`) do not need the executable bit and are not matched.
 */
const DIRECT_SCRIPT_RE = /^\s*"?\$\{CLAUDE_PLUGIN_ROOT\}"?\/([^\s"']+)/;

export interface HookScript {
  command: string;
  /** Path relative to the plugin root (POSIX). */
  rel: string;
  abs: string;
}

/** Scripts that `hooks/hooks.json` executes directly. */
export function hookScripts(pluginDir: string): HookScript[] {
  const file = path.join(pluginDir, "hooks", "hooks.json");
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  const commands: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      const obj = node as Record<string, unknown>;
      if (typeof obj.command === "string") commands.push(obj.command);
      for (const value of Object.values(obj)) walk(value);
    }
  };
  walk((data as { hooks?: unknown })?.hooks);
  const seen = new Set<string>();
  const scripts: HookScript[] = [];
  for (const command of commands) {
    const m = command.match(DIRECT_SCRIPT_RE);
    if (!m) continue;
    const rel = m[1] as string;
    if (seen.has(rel)) continue;
    seen.add(rel);
    scripts.push({
      command,
      rel,
      abs: path.join(pluginDir, ...rel.split("/")),
    });
  }
  return scripts;
}

/**
 * Mode of a file in the git index ("100755", "100644"), or undefined when the
 * file is not tracked or git is unavailable.
 */
export function gitIndexMode(file: string): string | undefined {
  try {
    const out = execFileSync(
      "git",
      ["ls-files", "-s", "--", path.basename(file)],
      { cwd: path.dirname(file), stdio: ["ignore", "pipe", "ignore"] },
    ).toString();
    return out.split(/\s+/)[0] || undefined;
  } catch {
    return undefined;
  }
}

export interface ScriptMode {
  /** Executable bit missing on disk (never reported on Windows). */
  disk: boolean;
  /** Tracked by git without the executable bit (what a clone gets). */
  index: boolean;
}

export function missingExecBits(file: string): ScriptMode {
  const disk =
    process.platform !== "win32" && (fs.statSync(file).mode & 0o111) === 0;
  const mode = gitIndexMode(file);
  return { disk, index: mode !== undefined && mode !== "100755" };
}

/** Hook scripts run directly but not executable (exit 126 at every event). */
export function checkHookScripts(pluginDir: string): PluginCheck[] {
  const checks: PluginCheck[] = [];
  for (const script of hookScripts(pluginDir)) {
    if (!fs.existsSync(script.abs)) {
      checks.push({
        level: "warn",
        file: script.abs,
        message: `${displayPath(script.abs)}: run by hooks/hooks.json but not found`,
      });
      continue;
    }
    const missing = missingExecBits(script.abs);
    if (missing.disk || missing.index) {
      const where = [
        missing.disk ? "on disk" : undefined,
        missing.index ? "in the git index" : undefined,
      ]
        .filter(Boolean)
        .join(" and ");
      checks.push({
        level: "error",
        file: script.abs,
        message: `${displayPath(script.abs)}: run by hooks/hooks.json but not executable ${where} (the hook fails with "Permission denied"); \`agmk repair --apply\` fixes it`,
      });
    }
  }
  return checks;
}

/** Every offline check of one local plugin. */
export function checkPluginFiles(
  pluginDir: string,
  claudeManifest: PluginManifest | undefined,
): PluginCheck[] {
  return [
    ...checkAgentPlugins(pluginDir, claudeManifest),
    ...checkFrontmatters(pluginDir),
    ...checkSkills(pluginDir),
    ...checkHookScripts(pluginDir),
  ];
}
