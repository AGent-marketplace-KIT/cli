import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as p from "@clack/prompts";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { writeConfig } from "../lib/config.js";
import {
  type PluginEntry,
  readMarketplace,
  writeMarketplace,
} from "../lib/marketplace.js";
import { addPlugin } from "./add.js";
import { buildCommand } from "./build.js";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});
afterEach(() => {
  process.exitCode = 0;
  vi.restoreAllMocks();
});

const REMOTES: PluginEntry[] = [
  {
    name: "gh-tool",
    source: { source: "github", repo: "acme/gh-tool", ref: "v1" },
  },
  {
    name: "sub-tool",
    source: {
      source: "git-subdir",
      url: "https://gitlab.com/team/mk.git",
      path: "plugins/sub-tool",
    },
    category: "DevOps",
  },
];

/**
 * A marketplace with local skill + mcp plugins and two remote entries. The
 * plugins are scaffolded without the Agent Plugins root manifest by default
 * (classic Claude Code plugins), which is what the mirrors are for.
 */
async function newMarketplace(
  targets = ["claude-code", "codex", "cursor"],
  portable = false,
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-build-"));
  tmpDirs.push(root);
  writeMarketplace(root, {
    name: "mk",
    owner: { name: "Owner" },
    description: "Plugins",
    plugins: [],
  });
  writeConfig(root, { pluginRoot: "./plugins", targets });
  const opts = { description: "d", interactive: false, portable };
  await addPlugin(root, "skill", "s", opts);
  const mp = readMarketplace(root);
  mp.plugins.push(...REMOTES);
  writeMarketplace(root, mp);
  await addPlugin(root, "mcp", "m", opts);
  return root;
}

const readJsonAt = (root: string, ...parts: string[]) =>
  JSON.parse(fs.readFileSync(path.join(root, ...parts), "utf8"));

async function warningsOf(fn: () => Promise<void>): Promise<string[]> {
  const warn = vi.spyOn(p.log, "warn").mockImplementation(() => {});
  await fn();
  return warn.mock.calls.map((c) => String(c[0]));
}

describe("build — registries come from the catalog (B7)", () => {
  it("lists every catalog entry for Codex, converting github to url", async () => {
    const root = await newMarketplace();
    await buildCommand(root, { quiet: true });
    const registry = readJsonAt(root, ".agents", "plugins", "marketplace.json");
    expect(registry.plugins.map((e: { name: string }) => e.name)).toEqual([
      "s",
      "gh-tool",
      "sub-tool",
      "m",
    ]);
    expect(registry.plugins[0].source).toEqual({
      source: "local",
      path: "./plugins/s",
    });
    expect(registry.plugins[1].source).toEqual({
      source: "url",
      url: "https://github.com/acme/gh-tool.git",
      ref: "v1",
    });
    expect(registry.plugins[2].source).toEqual(REMOTES[1]?.source);
    expect(registry.plugins[2].category).toBe("DevOps");
    expect(registry.plugins[0].category).toBe("Productivity");
  });

  it("lists only local plugins for Cursor and names the remote ones it leaves out", async () => {
    const root = await newMarketplace();
    const warnings = await warningsOf(() =>
      buildCommand(root, { quiet: true }),
    );
    const registry = readJsonAt(root, ".cursor-plugin", "marketplace.json");
    expect(registry.plugins).toEqual([
      { name: "s", source: "./plugins/s" },
      { name: "m", source: "./plugins/m" },
    ]);
    expect(registry.metadata).toEqual({ description: "Plugins" });
    const cursorWarnings = warnings.filter((w) => w.startsWith("Cursor:"));
    expect(cursorWarnings).toHaveLength(2);
    expect(cursorWarnings.some((w) => w.includes('"gh-tool"'))).toBe(true);
    expect(cursorWarnings.some((w) => w.includes('"sub-tool"'))).toBe(true);
  });

  it("ignores plugins that are on disk but not in the catalog", async () => {
    const root = await newMarketplace();
    const stray = path.join(root, "plugins", "stray", ".claude-plugin");
    fs.mkdirSync(stray, { recursive: true });
    fs.writeFileSync(path.join(stray, "plugin.json"), '{"name":"stray"}');
    await buildCommand(root, { quiet: true });
    const registry = readJsonAt(root, ".agents", "plugins", "marketplace.json");
    expect(
      registry.plugins.some((e: { name: string }) => e.name === "stray"),
    ).toBe(false);
    expect(
      fs.existsSync(path.join(root, "plugins", "stray", ".codex-plugin")),
    ).toBe(false);
  });

  it("is deterministic and --check passes right after a build", async () => {
    const root = await newMarketplace();
    await buildCommand(root, { quiet: true });
    const first = fs.readFileSync(
      path.join(root, ".agents", "plugins", "marketplace.json"),
      "utf8",
    );
    await buildCommand(root, { quiet: true });
    expect(
      fs.readFileSync(
        path.join(root, ".agents", "plugins", "marketplace.json"),
        "utf8",
      ),
    ).toBe(first);
    await buildCommand(root, { check: true, quiet: true });
    expect(process.exitCode).not.toBe(1);
  });
});

describe("build — filtered manifest mirrors (B9, B10, B14)", () => {
  it("drops Claude-only fields from both mirrors", async () => {
    const root = await newMarketplace();
    const manifestPath = path.join(
      root,
      "plugins",
      "s",
      ".claude-plugin",
      "plugin.json",
    );
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.userConfig = { token: { type: "string" } };
    manifest.lspServers = { ts: { command: "tsserver" } };
    manifest.license = "MIT";
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    await buildCommand(root, { quiet: true });
    for (const mirror of [".cursor-plugin", ".codex-plugin"]) {
      const m = readJsonAt(root, "plugins", "s", mirror, "plugin.json");
      expect(m.userConfig, mirror).toBeUndefined();
      expect(m.lspServers, mirror).toBeUndefined();
      expect(m.license, mirror).toBe("MIT");
      expect(m.name, mirror).toBe("s");
    }
  });

  it("points Cursor and Codex at .mcp.json, and Codex at skills/", async () => {
    const root = await newMarketplace();
    await buildCommand(root, { quiet: true });
    expect(
      readJsonAt(root, "plugins", "m", ".cursor-plugin", "plugin.json")
        .mcpServers,
    ).toBe("./.mcp.json");
    expect(
      readJsonAt(root, "plugins", "m", ".codex-plugin", "plugin.json")
        .mcpServers,
    ).toBe("./.mcp.json");
    const codexSkill = readJsonAt(
      root,
      "plugins",
      "s",
      ".codex-plugin",
      "plugin.json",
    );
    expect(codexSkill.skills).toBe("./skills/");
    expect(codexSkill.mcpServers).toBeUndefined();
  });

  it("warns that Claude-format hooks do not work in Cursor", async () => {
    const root = await newMarketplace(["cursor"]);
    await addPlugin(root, "hook", "h", {
      description: "d",
      interactive: false,
    });
    const warnings = await warningsOf(() =>
      buildCommand(root, { quiet: true }),
    );
    expect(warnings.some((w) => w.includes('"h"') && w.includes("hooks"))).toBe(
      true,
    );
  });

  it("skips the Codex mirror of a plugin with an Agent Plugins plugin.json, without deleting an existing one", async () => {
    const root = await newMarketplace(["codex"]);
    const dir = path.join(root, "plugins", "s");
    fs.writeFileSync(
      path.join(dir, "plugin.json"),
      JSON.stringify({
        $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
        name: "s",
      }),
    );
    await buildCommand(root, { quiet: true });
    expect(fs.existsSync(path.join(dir, ".codex-plugin"))).toBe(false);

    // An older mirror is kept and only reported by --check.
    fs.mkdirSync(path.join(dir, ".codex-plugin"));
    fs.writeFileSync(path.join(dir, ".codex-plugin", "plugin.json"), "{}\n");
    const info = vi.spyOn(p.log, "info").mockImplementation(() => {});
    await buildCommand(root, { check: true, quiet: true });
    expect(process.exitCode).not.toBe(1);
    expect(
      info.mock.calls.some((c) => String(c[0]).includes("no longer needed")),
    ).toBe(true);
    expect(fs.existsSync(path.join(dir, ".codex-plugin", "plugin.json"))).toBe(
      true,
    );
  });
});

describe("build — portable plugins (Agent Plugins root manifest)", () => {
  it("gets no Codex mirror, and Cursor reads its mcp.json", async () => {
    const root = await newMarketplace(["codex", "cursor"], true);
    await buildCommand(root, { quiet: true });
    for (const name of ["s", "m"]) {
      expect(
        fs.existsSync(path.join(root, "plugins", name, ".codex-plugin")),
        name,
      ).toBe(false);
    }
    const cursorMcp = readJsonAt(
      root,
      "plugins",
      "m",
      ".cursor-plugin",
      "plugin.json",
    );
    expect(cursorMcp.mcpServers).toBeUndefined();
    const registry = readJsonAt(root, ".agents", "plugins", "marketplace.json");
    expect(registry.plugins).toHaveLength(4);
  });
});
