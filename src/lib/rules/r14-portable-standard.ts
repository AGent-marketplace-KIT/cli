import path from "node:path";
import {
  AP_MCP_FILE,
  AP_VERSION,
  buildRootManifest,
  isPortable,
  rootManifestPath,
  toAgentPluginsMcp,
} from "../agent-plugins.js";
import { relPath } from "./context.js";
import { stageJson } from "./helpers.js";
import type { Finding, Rule } from "./types.js";

interface R14Fix {
  dir: string;
  root: Record<string, unknown>;
  mcp?: Record<string, unknown>;
}

/**
 * R14 — opt-in (`--spec 1.0.0`): a portable plugin (skills and MCP servers
 * only) without a root plugin.json gets the Agent Plugins manifest built from
 * its Claude manifest, and an mcp.json converted from its `.mcp.json`. When
 * the MCP conversion would need a guess (user environment variables, shell
 * commands, non-https URLs…), nothing is generated and the reason is reported.
 */
export const r14: Rule = {
  id: "R14",
  title: "Portable plugin without Agent Plugins manifest",
  detect(ctx) {
    if (ctx.options.spec !== AP_VERSION) return [];
    const findings: Finding[] = [];
    for (const plugin of ctx.plugins) {
      if (ctx.fs.exists(rootManifestPath(plugin.dir))) continue;
      if (plugin.claudeText !== undefined) continue; // unreadable: R04
      if (!isPortable(plugin.dir, plugin.claude, ctx.fs)) continue;
      const file = relPath(ctx.root, rootManifestPath(plugin.dir));
      const claude = plugin.claude ?? { name: plugin.name };
      const fix: R14Fix = { dir: plugin.dir, root: buildRootManifest(claude) };
      const mcpFile = path.join(plugin.dir, AP_MCP_FILE);
      const claudeMcpFile = path.join(plugin.dir, ".mcp.json");
      let claudeMcp: unknown;
      if (ctx.fs.exists(claudeMcpFile)) {
        try {
          claudeMcp = JSON.parse(ctx.fs.readText(claudeMcpFile));
        } catch {
          findings.push({
            rule: "R14",
            severity: "warn",
            file,
            message: `"${plugin.name}" is portable but its .mcp.json is not valid JSON: nothing generated`,
            fixable: "none",
          });
          continue;
        }
      } else if (claude.mcpServers && typeof claude.mcpServers === "object") {
        claudeMcp = { mcpServers: claude.mcpServers };
      }
      if (claudeMcp !== undefined && !ctx.fs.exists(mcpFile)) {
        const converted = toAgentPluginsMcp(claudeMcp);
        if (converted.status === "manual") {
          findings.push({
            rule: "R14",
            severity: "warn",
            file,
            message: `"${plugin.name}" is portable but its MCP configuration cannot be converted (${converted.reason}): nothing generated`,
            fixable: "none",
          });
          continue;
        }
        fix.mcp = converted.json;
      }
      findings.push({
        rule: "R14",
        severity: "warn",
        file,
        message: `"${plugin.name}" is portable: Agent Plugins ${AP_VERSION} plugin.json${fix.mcp ? " and mcp.json" : ""} generated`,
        fixable: "safe",
        data: fix,
      });
    }
    return findings;
  },
  fix(ctx, finding) {
    const fix = finding.data as R14Fix;
    if (!ctx.fs.exists(rootManifestPath(fix.dir)))
      stageJson(ctx, rootManifestPath(fix.dir), fix.root);
    const mcpFile = path.join(fix.dir, AP_MCP_FILE);
    if (fix.mcp && !ctx.fs.exists(mcpFile)) stageJson(ctx, mcpFile, fix.mcp);
  },
};
