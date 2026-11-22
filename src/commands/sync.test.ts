import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { JsonFileError } from "../lib/fsutils.js";
import {
  type PluginEntry,
  readMarketplace,
  writeMarketplace,
} from "../lib/marketplace.js";
import { buildCommand } from "./build.js";
import { syncCommand } from "./sync.js";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});
afterEach(() => {
  process.exitCode = 0;
});

function newMarketplace(
  plugins: PluginEntry[] = [],
  metadata: Record<string, unknown> = {},
): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-sync-"));
  tmpDirs.push(root);
  writeMarketplace(root, {
    name: "test-market",
    owner: { name: "Tester" },
    metadata,
    plugins,
  });
  fs.mkdirSync(path.join(root, "plugins"), { recursive: true });
  return root;
}

function writePluginDir(
  root: string,
  name: string,
  manifest: Record<string, unknown> | string,
  base = "plugins",
): void {
  const dir = path.join(root, base, name, ".claude-plugin");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "plugin.json"),
    typeof manifest === "string" ? manifest : JSON.stringify(manifest),
  );
}

describe("syncCommand", () => {
  it("adds a catalog entry for a plugin dir and copies version/description", async () => {
    const root = newMarketplace();
    writePluginDir(root, "formatter", {
      name: "formatter",
      version: "1.2.0",
      description: "fmt",
    });
    await syncCommand(root, { quiet: true });
    const entry = readMarketplace(root).plugins.find(
      (p) => p.name === "formatter",
    );
    expect(entry?.source).toBe("./plugins/formatter");
    expect(entry?.version).toBe("1.2.0");
    expect(entry?.description).toBe("fmt");
  });

  it("flags an orphaned local source with a non-zero exit code", async () => {
    const root = newMarketplace([{ name: "ghost", source: "./plugins/ghost" }]);
    await syncCommand(root);
    expect(process.exitCode).toBe(1);
  });

  it("leaves a remote object source untouched", async () => {
    const root = newMarketplace([
      { name: "remote", source: { source: "github", repo: "a/b" } },
    ]);
    await syncCommand(root, { quiet: true });
    const entry = readMarketplace(root).plugins.find(
      (p) => p.name === "remote",
    );
    expect(entry?.source).toEqual({ source: "github", repo: "a/b" });
  });

  it("keeps the catalog order and appends new plugins at the end", async () => {
    const root = newMarketplace([
      { name: "zeta", source: { source: "github", repo: "o/zeta" } },
      { name: "beta", source: "./plugins/beta" },
    ]);
    writePluginDir(root, "beta", { name: "beta", version: "1.0.0" });
    writePluginDir(root, "delta", { name: "delta" });
    writePluginDir(root, "alpha", { name: "alpha" });
    await syncCommand(root, { quiet: true });
    expect(readMarketplace(root).plugins.map((e) => e.name)).toEqual([
      "zeta",
      "beta",
      "alpha",
      "delta",
    ]);
  });

  it("does not rewrite files when already in sync", async () => {
    const root = newMarketplace();
    writePluginDir(root, "a", { name: "a", version: "1.0.0" });
    await syncCommand(root, { quiet: true });
    const second = await syncCommand(root, { quiet: true });
    expect(second?.written).toEqual([]);
  });
});

describe("syncCommand — unreadable manifests (B11)", () => {
  it("updates the valid plugins, reports the invalid one and exits 1", async () => {
    const root = newMarketplace();
    writePluginDir(root, "good-a", { name: "good-a", version: "1.0.0" });
    writePluginDir(
      root,
      "broken",
      '{ "name": "broken", "description": "a "b"" }',
    );
    writePluginDir(root, "good-b", { name: "good-b", version: "2.0.0" });
    const result = await syncCommand(root);
    expect(process.exitCode).toBe(1);
    const mp = readMarketplace(root);
    expect(mp.plugins.map((e) => e.name)).toEqual(["good-a", "good-b"]);
    expect(mp.plugins.map((e) => e.version)).toEqual(["1.0.0", "2.0.0"]);
    expect(result?.errors).toHaveLength(1);
    expect(result?.errors[0]?.error).toMatch(
      /broken[/\\]\.claude-plugin[/\\]plugin\.json: invalid JSON at line 1, column \d+/,
    );
  });

  it("reports an invalid catalog with its position instead of a SyntaxError", async () => {
    const root = newMarketplace();
    fs.writeFileSync(
      path.join(root, ".claude-plugin", "marketplace.json"),
      '{\n  "name": "x",\n  "plugins": [,]\n}\n',
    );
    await expect(syncCommand(root)).rejects.toThrow(JsonFileError);
    await expect(syncCommand(root)).rejects.toThrow(/line 3, column/);
  });
});

describe("catalogs written by agmk 0.10.0 (legacy metadata)", () => {
  it("still sync and build with metadata.pluginRoot and metadata.targets", async () => {
    const root = newMarketplace([], {
      version: "1.0.0",
      pluginRoot: "./packages",
      targets: ["claude-code", "codex"],
    });
    writePluginDir(
      root,
      "tool",
      { name: "tool", version: "0.1.0" },
      "packages",
    );
    await syncCommand(root, { quiet: true });
    expect(readMarketplace(root).plugins).toEqual([
      { name: "tool", source: "./packages/tool", version: "0.1.0" },
    ]);
    await buildCommand(root, { quiet: true });
    expect(process.exitCode).not.toBe(1);
    const registry = JSON.parse(
      fs.readFileSync(
        path.join(root, ".agents", "plugins", "marketplace.json"),
        "utf8",
      ),
    );
    expect(registry.plugins[0].source).toEqual({
      source: "local",
      path: "./packages/tool",
    });
    expect(
      fs.existsSync(
        path.join(root, "packages", "tool", ".codex-plugin", "plugin.json"),
      ),
    ).toBe(true);
  });
});

describe("syncCommand — Agent Plugins root manifest", () => {
  const AP = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";

  it("refreshes an existing root plugin.json from the Claude manifest", async () => {
    const root = newMarketplace();
    writePluginDir(root, "s", {
      name: "s",
      version: "1.2.0",
      description: "new",
    });
    fs.writeFileSync(
      path.join(root, "plugins", "s", "plugin.json"),
      JSON.stringify({ $schema: AP, name: "s", version: "1.0.0" }),
    );
    await syncCommand(root, { quiet: true });
    expect(
      JSON.parse(
        fs.readFileSync(path.join(root, "plugins", "s", "plugin.json"), "utf8"),
      ),
    ).toEqual({ $schema: AP, name: "s", version: "1.2.0", description: "new" });
  });

  it("never creates a root plugin.json", async () => {
    const root = newMarketplace();
    writePluginDir(root, "s", { name: "s", version: "1.0.0" });
    await syncCommand(root, { quiet: true });
    expect(fs.existsSync(path.join(root, "plugins", "s", "plugin.json"))).toBe(
      false,
    );
  });

  it("adds a plugin that only has an Agent Plugins plugin.json", async () => {
    const root = newMarketplace();
    fs.mkdirSync(path.join(root, "plugins", "ap"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "plugins", "ap", "plugin.json"),
      JSON.stringify({ $schema: AP, name: "ap", version: "3.0.0" }),
    );
    await syncCommand(root, { quiet: true });
    expect(readMarketplace(root).plugins).toEqual([
      { name: "ap", source: "./plugins/ap", version: "3.0.0" },
    ]);
  });
});
