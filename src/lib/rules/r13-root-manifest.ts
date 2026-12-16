import fs from "node:fs";
import path from "node:path";
import {
  AP_MCP_FILE,
  AP_MCP_SCHEMA,
  AP_PLUGIN_SCHEMA,
  AP_VERSION,
  agentPluginsVersion,
  buildRootManifest,
  checkMcpSemantics,
  extensionProblems,
  isAgentPluginsSchema,
  isPortable,
  nonPortableReasons,
  rootManifestPath,
  type SchemaProblem,
  toAgentPluginsMcp,
  validateMcpData,
  validateRootManifestData,
} from "../agent-plugins.js";
import { relPath } from "./context.js";
import { stageJson } from "./helpers.js";
import type { Finding, RepairPlugin, Rule } from "./types.js";

type R13Fix =
  | { kind: "root"; path: string; content: Record<string, unknown> }
  | { kind: "mcp-create"; path: string; content: Record<string, unknown> }
  | { kind: "mcp-version"; path: string };

/** JSON with sorted keys, to compare documents regardless of key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, (v as Record<string, unknown>)[k]]),
        )
      : v,
  );
}

/** True when `abs` exists on disk and resolves outside the plugin root (§4.1). */
function resolvesOutside(pluginDir: string, abs: string): boolean {
  try {
    const root = fs.realpathSync(pluginDir);
    const real = fs.realpathSync(abs);
    return real !== root && !real.startsWith(`${root}${path.sep}`);
  } catch {
    return false;
  }
}

// biome-ignore lint/suspicious/noTemplateCurlyInString: placeholder name
const PLUGIN_ROOT = "${PLUGIN_ROOT}";

/**
 * Stdio `command` and `cwd` values rooted in the plugin (`./…`,
 * `${PLUGIN_ROOT}…`) that exist on disk but resolve outside it, through a
 * symbolic link (§4.1): clients treat the server entry as invalid.
 */
function mcpContainment(pluginDir: string, mcp: unknown): SchemaProblem[] {
  const servers = (mcp as { mcpServers?: unknown }).mcpServers;
  if (!servers || typeof servers !== "object") return [];
  const problems: SchemaProblem[] = [];
  for (const [name, raw] of Object.entries(servers)) {
    if (!raw || typeof raw !== "object") continue;
    const s = raw as Record<string, unknown>;
    if (s.type !== "stdio") continue;
    for (const key of ["command", "cwd"] as const) {
      const value = s[key];
      if (typeof value !== "string") continue;
      let rel: string | undefined;
      if (value.startsWith("./")) rel = value.slice(2);
      else if (key === "cwd" && value === PLUGIN_ROOT) rel = "";
      else if (key === "cwd" && value.startsWith(`${PLUGIN_ROOT}/`))
        rel = value.slice(PLUGIN_ROOT.length + 1);
      if (rel === undefined) continue;
      if (resolvesOutside(pluginDir, path.join(pluginDir, rel))) {
        problems.push({
          level: "error",
          message: `/mcpServers/${name}: ${key} "${value}" resolves outside the plugin root (symbolic link)`,
        });
      }
    }
  }
  return problems;
}

/** The plugin's MCP configuration in Claude Code's format, if any. */
function claudeMcpSource(
  ctx: Parameters<Rule["detect"]>[0],
  plugin: RepairPlugin,
): { from: string; data: unknown } | undefined {
  const file = path.join(plugin.dir, ".mcp.json");
  if (ctx.fs.exists(file)) {
    try {
      return { from: ".mcp.json", data: JSON.parse(ctx.fs.readText(file)) };
    } catch {
      return undefined;
    }
  }
  const inline = plugin.claude?.mcpServers;
  if (inline && typeof inline === "object") {
    return {
      from: '"mcpServers" in .claude-plugin/plugin.json',
      data: { mcpServers: inline },
    };
  }
  return undefined;
}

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
 * R13 — Agent Plugins 1.0.0 root manifest and mcp.json (agmk implements the
 * published 1.0.0 only; any other `$schema` version is reported):
 * - root plugin.json without `$schema`: the 1.0.0 `$schema` is added when the
 *   rest of the file is valid and the plugin is portable;
 * - a 1.0.0 root manifest is re-synchronized from `.claude-plugin/plugin.json`
 *   (the source of truth), which also drops fields the schema refuses;
 * - an mcp.json of another version than plugin.json gets the same version,
 *   when its content is valid 1.0.0 (otherwise reported);
 * - a portable plugin whose MCP servers are only in Claude Code's format
 *   (`.mcp.json` or inline) gets an mcp.json converted from them, since Agent
 *   Plugins clients only read mcp.json;
 * - reported: unsupported version, schema errors without a Claude manifest,
 *   non-portable plugin with a root manifest, `skills` or `mcp.json` of the
 *   wrong kind, files resolving outside the plugin root (§4.1, including stdio
 *   `command` and `cwd`), extension namespaces that are not reverse-domain
 *   (§8), mcp.json rules beyond the schema (§7.2.1: commands, paths, URLs,
 *   headers, secrets, sse), and an mcp.json no longer in step with
 *   `.mcp.json`.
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
          for (const problem of extensionProblems(data)) {
            findings.push({
              rule: "R13",
              severity: problem.level,
              file,
              message: problem.message,
              fixable: "none",
            });
          }
          const skillsDir = path.join(plugin.dir, "skills");
          if (ctx.fs.exists(skillsDir) && !ctx.fs.isDirectory(skillsDir)) {
            findings.push({
              rule: "R13",
              severity: "error",
              file: relPath(ctx.root, skillsDir),
              message:
                "skills must be a directory: Agent Plugins clients ignore the plugin's skills",
              fixable: "none",
            });
          }
          const packaged = [
            rootFile,
            path.join(plugin.dir, AP_MCP_FILE),
            skillsDir,
          ];
          for (const d of ctx.fs.list(skillsDir)) {
            packaged.push(path.join(skillsDir, d.name));
            packaged.push(path.join(skillsDir, d.name, "SKILL.md"));
          }
          for (const abs of packaged) {
            if (resolvesOutside(plugin.dir, abs)) {
              findings.push({
                rule: "R13",
                severity: "error",
                file: relPath(ctx.root, abs),
                message:
                  "resolves outside the plugin root (symbolic link): clients reject it",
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
      const mcpRel = relPath(ctx.root, mcpFile);
      if (ctx.fs.isDirectory(mcpFile)) {
        findings.push({
          rule: "R13",
          severity: "error",
          file: mcpRel,
          message: "mcp.json must be a file: Agent Plugins clients disable MCP",
          fixable: "none",
        });
        continue;
      }
      const mcp = readJsonObject(ctx, mcpFile);
      const source =
        rootVersion === AP_VERSION ? claudeMcpSource(ctx, plugin) : undefined;
      if (!mcp && source) {
        const converted = toAgentPluginsMcp(source.data);
        findings.push(
          converted.status === "fixed"
            ? {
                rule: "R13",
                severity: "warn",
                file: mcpRel,
                message: `the MCP servers are only in ${source.from}, which Agent Plugins clients do not read: mcp.json generated`,
                fixable: "safe",
                data: {
                  kind: "mcp-create",
                  path: mcpFile,
                  content: converted.json,
                } satisfies R13Fix,
              }
            : {
                rule: "R13",
                severity: "warn",
                file: mcpRel,
                message: `the MCP servers are only in ${source.from}, which Agent Plugins clients do not read, and cannot be converted (${converted.reason}): write mcp.json by hand`,
                fixable: "none",
              },
        );
      }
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
          const targets = `mcp.json targets ${mcpVersion ? `Agent Plugins ${mcpVersion}` : "no Agent Plugins version"} but plugin.json targets ${AP_VERSION}`;
          // Only a change of `$schema`: safe when the content is valid 1.0.0
          // (not, say, a server using fields of a later draft).
          const invalid = validateMcpData({ ...mcp, $schema: AP_MCP_SCHEMA });
          findings.push(
            invalid.length === 0
              ? {
                  rule: "R13",
                  severity: "error",
                  file: mcpRel,
                  message: `${targets}: aligned`,
                  fixable: "safe",
                  data: { kind: "mcp-version", path: mcpFile } satisfies R13Fix,
                }
              : {
                  rule: "R13",
                  severity: "error",
                  file: mcpRel,
                  message: `${targets}, and its content is not valid Agent Plugins ${AP_VERSION} (${invalid.map((p) => p.message).join("; ")}): fix it by hand`,
                  fixable: "none",
                },
          );
        } else if (mcpVersion === AP_VERSION) {
          for (const problem of [
            ...validateMcpData(mcp),
            ...checkMcpSemantics(mcp),
            ...mcpContainment(plugin.dir, mcp),
          ]) {
            findings.push({
              rule: "R13",
              severity: problem.level,
              file: mcpRel,
              message:
                problem.level === "error"
                  ? `${problem.message}: fix it by hand`
                  : problem.message,
              fixable: "none",
            });
          }
          if (source?.from === ".mcp.json") {
            const converted = toAgentPluginsMcp(source.data);
            if (
              converted.status === "fixed" &&
              canonical(converted.json) !== canonical(mcp)
            ) {
              findings.push({
                rule: "R13",
                severity: "warn",
                file: mcpRel,
                message:
                  "mcp.json is not in step with .mcp.json (Claude Code reads one, the other clients the other): update both",
                fixable: "none",
              });
            }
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
    if (fix.kind === "mcp-create") {
      if (!ctx.fs.exists(fix.path)) stageJson(ctx, fix.path, fix.content);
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
