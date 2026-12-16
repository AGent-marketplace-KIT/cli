import fs from "node:fs";
import path from "node:path";
import {
  AP_MCP_FILE,
  buildRootManifest,
  claudeManifestFromRoot,
  isAgentPluginsSchema,
  readRootManifest,
  rootManifestPath,
  syncRootManifest,
} from "./agent-plugins.js";
import {
  MARKETPLACE_DIR,
  PLUGIN_MANIFEST_FILE,
  PORTABLE_TEMPLATES,
} from "./constants.js";
import {
  copyTemplateDir,
  readJson,
  type TemplateVars,
  writeJson,
} from "./fsutils.js";
import { buildPluginManifest } from "./manifest.js";
import type { PluginManifest } from "./marketplace.js";
import type { ResolvedTemplate } from "./templates.js";

export function titleCase(kebab: string): string {
  return kebab
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Placeholders available to plugin templates. `descriptionYaml` is the
 * description as a JSON string literal, which is also a valid YAML scalar: use
 * it in frontmatters (`description: {{descriptionYaml}}`) so that `: `, `"`,
 * `\` or `#` in the user's text never break the YAML.
 */
export function pluginTemplateVars(
  name: string,
  description: string,
  authorName: string,
): TemplateVars {
  return {
    pluginName: name,
    pluginTitle: titleCase(name),
    description,
    descriptionYaml: JSON.stringify(description),
    authorName,
  };
}

export function pluginManifestPath(pluginDir: string): string {
  return path.join(pluginDir, MARKETPLACE_DIR, PLUGIN_MANIFEST_FILE);
}

export interface ScaffoldOptions {
  /** Overwrite the description of a non-built-in template's manifest. */
  overrideDescription?: boolean;
  /**
   * For the portable built-in templates (skill, mcp): also write the Agent
   * Plugins root `plugin.json`. Default true; `--no-portable` sets false.
   */
  portable?: boolean;
}

/**
 * Copy a resolved template into `destDir` and write its manifest:
 * - built-in templates get a manifest built as an object (never rendered text);
 *   the portable ones (skill, mcp) also get the Agent Plugins root plugin.json;
 * - other templates keep theirs, with the chosen name (and description) forced;
 *   a template that only ships an Agent Plugins root plugin.json gets its
 *   Claude manifest generated from it.
 * The manifest is then read back, so a caller that registers the plugin only
 * after this returns never registers an unparseable plugin. Throws on any
 * failure; cleaning up `destDir` is the caller's job.
 */
export function scaffoldPlugin(
  resolved: ResolvedTemplate,
  destDir: string,
  vars: TemplateVars,
  opts: ScaffoldOptions = {},
): PluginManifest {
  copyTemplateDir(resolved.dir, destDir, vars);
  const manifestPath = pluginManifestPath(destDir);
  if (resolved.builtin) {
    writeJson(
      manifestPath,
      buildPluginManifest({
        pluginName: vars.pluginName ?? "",
        description: vars.description ?? "",
        authorName: vars.authorName ?? "",
      }),
    );
  } else if (fs.existsSync(manifestPath)) {
    let manifest: Record<string, unknown>;
    try {
      manifest = readJson<Record<string, unknown>>(manifestPath);
    } catch (err) {
      throw new Error(
        `The template's ${MARKETPLACE_DIR}/${PLUGIN_MANIFEST_FILE} is not valid JSON (${(err as Error).message}).`,
      );
    }
    manifest.name = vars.pluginName;
    if (opts.overrideDescription) manifest.description = vars.description;
    writeJson(manifestPath, manifest);
  } else {
    const root = readRootManifest(destDir);
    if (root && isAgentPluginsSchema(root.$schema)) {
      root.name = vars.pluginName;
      if (opts.overrideDescription) root.description = vars.description;
      writeJson(manifestPath, claudeManifestFromRoot(root));
    }
  }
  const manifest = readJson<PluginManifest>(manifestPath);

  if (resolved.builtin) {
    if (resolved.template && PORTABLE_TEMPLATES.includes(resolved.template)) {
      if (opts.portable === false) {
        // mcp.json only makes sense next to a root manifest.
        fs.rmSync(path.join(destDir, AP_MCP_FILE), { force: true });
      } else {
        writeJson(rootManifestPath(destDir), buildRootManifest(manifest));
      }
    }
  } else {
    // A template's own Agent Plugins manifest follows the chosen identity.
    syncRootManifest(destDir, manifest);
  }
  return manifest;
}
