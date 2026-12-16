export const MARKETPLACE_SCHEMA_URL =
  "https://json.schemastore.org/claude-code-marketplace.json";

export const MARKETPLACE_DIR = ".claude-plugin";
export const MARKETPLACE_FILE = "marketplace.json";
export const PLUGIN_MANIFEST_FILE = "plugin.json";
export const DEFAULT_PLUGIN_ROOT = "./plugins";

/**
 * Names Claude Code reserves for official, community and internal marketplaces.
 * Compared after normalization (see `isReservedMarketplaceName`), so case and
 * separator variants are reserved too.
 */
export const RESERVED_MARKETPLACE_NAMES = [
  // Official
  "claude-code-marketplace",
  "claude-code-plugins",
  "claude-plugins-official",
  "anthropic-marketplace",
  "anthropic-plugins",
  "agent-skills",
  "anthropic-agent-skills",
  "life-sciences",
  "knowledge-work-plugins",
  "claude-for-legal",
  "claude-for-financial-services",
  "financial-services-plugins",
  "first-party-plugins",
  "claude-tag-plugins",
  // Community
  "claude-community",
  "claude-plugins-community",
  "healthcare",
  // Plugin directory
  "anthropic-plugin-directory",
  "claude-plugin-directory",
  // Internal
  "inline",
  "builtin",
  "skills-dir",
  "synced",
  "claude-plugin-test",
  // Package managers (any case)
  "npm",
  "pip",
  "uv",
  "cargo",
  "github",
  "gh",
];

/** Any marketplace name starting with this prefix is reserved. */
export const RESERVED_MARKETPLACE_PREFIX = "claudeai-";

/** Maximum length of a plugin or marketplace name (Agent Plugins §5.5). */
export const MAX_NAME_LENGTH = 64;

export const KEBAB_CASE_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Canonical form used to compare a name against the reserved list: lowercase,
 * without a trailing period, and with every symbol other than `_` read as `-`
 * (so `Claude.Code.Plugins` matches `claude-code-plugins`).
 */
function normalizeReservedName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/[^a-z0-9_]/g, "-");
}

const RESERVED_SET = new Set(RESERVED_MARKETPLACE_NAMES);

export function isReservedMarketplaceName(name: string): boolean {
  const normalized = normalizeReservedName(name);
  return (
    RESERVED_SET.has(normalized) ||
    normalized.startsWith(RESERVED_MARKETPLACE_PREFIX)
  );
}

/** Why `name` is not a valid plugin name, or undefined when it is. */
export function pluginNameError(name: string): string | undefined {
  if (!KEBAB_CASE_RE.test(name)) {
    return `"${name}" must be kebab-case (lowercase letters, digits, hyphens)`;
  }
  if (name.length > MAX_NAME_LENGTH) {
    return `"${name}" is ${name.length} characters long (max ${MAX_NAME_LENGTH})`;
  }
  return undefined;
}

/** Why `name` is not a valid marketplace name, or undefined when it is. */
export function marketplaceNameError(name: string): string | undefined {
  // Reserved first: it is the more useful message for a variant such as
  // "claude.code.plugins", which is not kebab-case either.
  if (isReservedMarketplaceName(name)) {
    return `"${name}" is reserved by Claude Code and cannot be used as a marketplace name`;
  }
  return pluginNameError(name);
}

/**
 * Email rule of Zod's `z.email()`, which Copilot applies to `owner.email`: it
 * rejects the whole marketplace on mismatch (e.g. a TLD shorter than 2
 * characters, or a host without a dot). If a real case diverges, Copilot's
 * behavior is the reference.
 */
const EMAIL_RE =
  /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(email);
}

export const PLUGIN_TEMPLATES = [
  "skill",
  "command",
  "agent",
  "hook",
  "mcp",
] as const;
export type PluginTemplate = (typeof PLUGIN_TEMPLATES)[number];

/**
 * Built-in templates that are portable (only skills and MCP servers): they also
 * get an Agent Plugins root `plugin.json` (and `mcp.json`), unless
 * `--no-portable`.
 */
export const PORTABLE_TEMPLATES: readonly PluginTemplate[] = ["skill", "mcp"];

export const TEMPLATE_DESCRIPTIONS: Record<PluginTemplate, string> = {
  skill:
    "Plugin exposing an Agent Skill (SKILL.md): reference knowledge or a repeatable procedure Claude loads on demand. Portable (Agent Plugins).",
  command:
    "Plugin exposing a slash command (commands/<name>.md): a prompt shortcut invoked as /<plugin>:<name>.",
  agent:
    "Plugin exposing a subagent (agents/<name>.md): a named specialist with its own role and instructions.",
  hook: "Plugin exposing an event handler (hooks/hooks.json + script): deterministic automation on Claude Code lifecycle events.",
  mcp: "Plugin bundling an MCP server (.mcp.json + mcp.json + zero-dependency Node stdio server): external tools for Claude. Portable (Agent Plugins).",
};
