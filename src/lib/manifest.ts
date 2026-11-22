import type { PluginManifest } from "./marketplace.js";

export interface PluginManifestVars {
  pluginName: string;
  description: string;
  authorName: string;
}

/** Version written into every freshly scaffolded plugin manifest. */
export const INITIAL_PLUGIN_VERSION = "0.1.0";

/**
 * The `.claude-plugin/plugin.json` of a plugin scaffolded from a built-in
 * template. Built as an object (and written with `writeJson`) so that any user
 * input — quotes, backslashes, non-ASCII — always yields valid JSON.
 */
export function buildPluginManifest(vars: PluginManifestVars): PluginManifest {
  return {
    name: vars.pluginName,
    version: INITIAL_PLUGIN_VERSION,
    description: vars.description,
    author: { name: vars.authorName },
  };
}
