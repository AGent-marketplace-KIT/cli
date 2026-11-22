import path from "node:path";
import {
  AP_MCP_FILE,
  AP_MCP_SCHEMA,
  AP_PLUGIN_SCHEMA,
  AP_VERSION,
  agentPluginsVersion,
  buildRootManifest,
  isAgentPluginsSchema,
  isPortable,
  nonPortableReasons,
  rootManifestPath,
  validateMcpData,
  validateRootManifestData,
} from "../agent-plugins.js";
import { relPath } from "./context.js";
import { stageJson } from "./helpers.js";
import type { Finding, RepairPlugin, Rule } from "./types.js";

type R13Fix =
  | { kind: "root"; path: string; content: Record<string, unknown> }
  | { kind: "mcp-version"; path: string };

function readJsonObject(
  ctx: Parameters<Rule["detect"]>[0],
  abs: string,
): Record<string, unknown> | "invalid" | undefined {
  if (!ctx.fs.exists(abs)) return undefined;
  try {
    const data = JSON.parse(ctx.fs.readText(abs));
    return data && typeof data === "object" && !Array.isArray(data)
      ? data
      : "invalid";
  } catch {
    return "invalid";
  }
}

/** The root manifest R13 would write, or undefined when it cannot decide. */
function expectedRoot(
  plugin: RepairPlugin,
  data: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!plugin.claude) return undefined;
  return buildRootManifest(plugin.claude, data.extensions);
}

/**
 * R13 — Agent Plugins root manifest and mcp.json:
 * - root plugin.json without `$schema`: the 1.0.0 `$schema` is added when the
 *   rest of the file is valid and the plugin is portable;
 * - a 1.0.0 root manifest is re-synchronized from `.claude-plugin/plugin.json`
 *   (the source of truth), which also drops fields the schema refuses;
 * - an mcp.json of another version than plugin.json gets the same version;
 * - anything else (unsupported version, schema errors without a Claude
 *   manifest, non-portable plugin with a root manifest) is reported.
 */
export const r13: Rule = {
  id: "R13",
  title: "Agent Plugins root manifest",
  detect(ctx) {
    const findings: Finding[] = [];
    for (const plugin of ctx.plugins) {
      const rootFile = rootManifestPath(plugin.dir);
      const file = relPath(ctx.root, rootFile);
      const data = readJsonObject(ctx, rootFile);
      let rootVersion: string | undefined;
      if (data === "invalid") {
        findings.push({
          rule: "R13",
          severity: "error",
          file,
          message: "plugin.json is not a valid JSON object: fix it by hand",
          fixable: "none",
        });
      } else if (data && !isAgentPluginsSchema(data.$schema)) {
        const candidate = { $schema: AP_PLUGIN_SCHEMA, ...data };
        const valid = validateRootManifestData(candidate).length === 0;
        const portable = isPortable(plugin.dir, plugin.claude, ctx.fs);
        if (valid && portable) {
          findings.push({
            rule: "R13",
            severity: "warn",
            file,
            message: `plugin.json has no Agent Plugins $schema (read as a legacy Copilot manifest): "${AP_PLUGIN_SCHEMA}" is added`,
            fixable: "safe",
            data: {
              kind: "root",
              path: rootFile,
              content: expectedRoot(plugin, candidate) ?? candidate,
            } satisfies R13Fix,
          });
        } else {
          findings.push({
            rule: "R13",
            severity: "warn",
            file,
            message: `plugin.json has no Agent Plugins $schema (read as a legacy Copilot manifest)${valid ? "" : " and is not a valid Agent Plugins manifest"}${portable ? "" : ", and the plugin is not portable"}: left as is`,
            fixable: "none",
          });
        }
      } else if (data) {
        rootVersion = agentPluginsVersion(data.$schema);
        if (rootVersion !== AP_VERSION) {
          findings.push({
            rule: "R13",
            severity: "error",
            file,
            message: `unsupported Agent Plugins version ${rootVersion} (agmk supports ${AP_VERSION}): fix it by hand`,
            fixable: "none",
          });
        } else {
          const problems = validateRootManifestData(data);
          const expected = expectedRoot(plugin, data);
          if (expected && JSON.stringify(expected) !== JSON.stringify(data)) {
            findings.push({
              rule: "R13",
              severity: problems.some((p) => p.level === "error")
                ? "error"
                : "warn",
              file,
              message: `plugin.json differs from .claude-plugin/plugin.json${problems.length ? ` (${problems.map((p) => p.message).join("; ")})` : ""}: re-synchronized`,
              fixable: "safe",
              data: {
                kind: "root",
                path: rootFile,
                content: expected,
              } satisfies R13Fix,
            });
          } else if (problems.length > 0) {
            for (const problem of problems) {
              findings.push({
                rule: "R13",
                severity: problem.level,
                file,
                message: `${problem.message}: fix it by hand`,
                fixable: "none",
              });
            }
          }
          const reasons = nonPortableReasons(plugin.dir, plugin.claude, ctx.fs);
          if (reasons.length > 0) {
            findings.push({
              rule: "R13",
              severity: "warn",
              file,
              message: `the plugin is not portable (${reasons.join(", ")}) but has an Agent Plugins manifest: Copilot will not load its commands, agents and hooks`,
              fixable: "none",
            });
          }
        }
      }

      const mcpFile = path.join(plugin.dir, AP_MCP_FILE);
      const mcp = readJsonObject(ctx, mcpFile);
      const mcpRel = relPath(ctx.root, mcpFile);
      if (mcp === "invalid") {
        findings.push({
          rule: "R13",
          severity: "error",
          file: mcpRel,
          message: "mcp.json is not a valid JSON object: fix it by hand",
          fixable: "none",
        });
      } else if (mcp) {
        const mcpVersion = agentPluginsVersion(mcp.$schema);
        if (rootVersion === AP_VERSION && mcpVersion !== AP_VERSION) {
          findings.push({
            rule: "R13",
            severity: "error",
            file: mcpRel,
            message: `mcp.json targets ${mcpVersion ? `Agent Plugins ${mcpVersion}` : "no Agent Plugins version"} but plugin.json targets ${AP_VERSION}: aligned`,
            fixable: "safe",
            data: { kind: "mcp-version", path: mcpFile } satisfies R13Fix,
          });
        } else if (mcpVersion === AP_VERSION) {
          for (const problem of validateMcpData(mcp)) {
            findings.push({
              rule: "R13",
              severity: "error",
              file: mcpRel,
              message: `${problem.message}: fix it by hand`,
              fixable: "none",
            });
          }
        }
      }
    }
    return findings;
  },
  fix(ctx, finding) {
    const fix = finding.data as R13Fix;
    if (fix.kind === "root") {
      stageJson(ctx, fix.path, fix.content);
      return;
    }
    const mcp = JSON.parse(ctx.fs.readText(fix.path)) as Record<
      string,
      unknown
    >;
    const { $schema: _old, ...rest } = mcp;
    stageJson(ctx, fix.path, { $schema: AP_MCP_SCHEMA, ...rest });
  },
};
