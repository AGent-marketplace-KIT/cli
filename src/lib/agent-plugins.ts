import fs from "node:fs";
import path from "node:path";

/**
 * Agent Plugins (https://github.com/agentplugins/agent-plugins-spec): the
 * portable plugin format read by Copilot, Cursor, Codex, VS Code, Kiro… from a
 * `plugin.json` at the plugin root (and `mcp.json` for MCP servers).
 */
export const AP_VERSION = "1.0.0";
export const AP_SCHEMA_PREFIX = "https://agent-plugins.org/schemas/";
export const AP_PLUGIN_SCHEMA = `${AP_SCHEMA_PREFIX}${AP_VERSION}/plugin.schema.json`;
export const AP_MCP_SCHEMA = `${AP_SCHEMA_PREFIX}${AP_VERSION}/mcp.schema.json`;

/** Root manifest file name (Agent Plugins §5.1). */
export const ROOT_MANIFEST_FILE = "plugin.json";

export function rootManifestPath(pluginDir: string): string {
  return path.join(pluginDir, ROOT_MANIFEST_FILE);
}

/** True when `$schema` names an Agent Plugins schema (any version). */
export function isAgentPluginsSchema(schema: unknown): boolean {
  return typeof schema === "string" && schema.startsWith(AP_SCHEMA_PREFIX);
}

/**
 * True when the plugin has a root `plugin.json` declaring an Agent Plugins
 * `$schema`. An unreadable file counts as absent here (validate reports it).
 */
export function hasAgentPluginsManifest(pluginDir: string): boolean {
  try {
    const data = JSON.parse(
      fs.readFileSync(rootManifestPath(pluginDir), "utf8"),
    ) as { $schema?: unknown };
    return isAgentPluginsSchema(data?.$schema);
  } catch {
    return false;
  }
}
