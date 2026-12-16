import path from "node:path";
import YAML from "yaml";
import { type FileIO, nodeIO } from "./vfs.js";

/**
 * Shared readers for the plugin files the repair rules inspect (frontmatters,
 * skills, hook scripts). Pure reads through a FileIO, no writes.
 */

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

/** `skills/<name>/SKILL.md` files of a plugin, as `[skillDirName, path]`. */
export function skillFiles(
  pluginDir: string,
  io: FileIO = nodeIO,
): [string, string][] {
  const out: [string, string][] = [];
  for (const d of io.list(path.join(pluginDir, "skills"))) {
    if (!d.dir) continue;
    const file = path.join(pluginDir, "skills", d.name, "SKILL.md");
    // A skill is a SKILL.md that is a regular file (Agent Plugins §7.1).
    if (io.exists(file) && !io.isDirectory(file)) out.push([d.name, file]);
  }
  return out;
}

/** Markdown files whose frontmatter a client parses: skills, agents, commands. */
export function frontmatterFiles(
  pluginDir: string,
  io: FileIO = nodeIO,
): string[] {
  const out = skillFiles(pluginDir, io).map(([, file]) => file);
  for (const sub of ["agents", "commands"]) {
    for (const d of io.list(path.join(pluginDir, sub))) {
      if (!d.dir && d.name.endsWith(".md"))
        out.push(path.join(pluginDir, sub, d.name));
    }
  }
  return out;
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
export function hookScripts(
  pluginDir: string,
  io: FileIO = nodeIO,
): HookScript[] {
  const file = path.join(pluginDir, "hooks", "hooks.json");
  let data: unknown;
  try {
    data = JSON.parse(io.readText(file));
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
