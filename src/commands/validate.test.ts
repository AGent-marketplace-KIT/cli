import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as p from "@clack/prompts";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { type PluginEntry, writeMarketplace } from "../lib/marketplace.js";
import { validateCommand } from "./validate.js";

// Simulate the Claude CLI being absent so validation exercises the local checks
// only (and stays hermetic regardless of what's installed on the test machine).
vi.mock("node:child_process", () => ({
  execFileSync: () => {
    const err = new Error("not found") as NodeJS.ErrnoException;
    err.code = "ENOENT";
    throw err;
  },
}));

const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});
afterEach(() => {
  process.exitCode = 0;
  vi.restoreAllMocks();
});

/** Messages passed to p.log.warn while running `fn`. */
async function warningsOf(fn: () => Promise<void>): Promise<string[]> {
  const warn = vi.spyOn(p.log, "warn").mockImplementation(() => {});
  await fn();
  return warn.mock.calls.map((c) => String(c[0]));
}

function newMarketplace(plugins: PluginEntry[] = []): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-validate-"));
  tmpDirs.push(root);
  writeMarketplace(root, {
    name: "test-market",
    owner: { name: "Tester" },
    metadata: { pluginRoot: "./plugins" },
    plugins,
  });
  fs.mkdirSync(path.join(root, "plugins"), { recursive: true });
  return root;
}

describe("validateCommand", () => {
  it("passes a well-formed catalog", async () => {
    const root = newMarketplace();
    await validateCommand(root);
    expect(process.exitCode).not.toBe(1);
  });

  it("fails on duplicate plugin names", async () => {
    const root = newMarketplace([
      { name: "dup", source: { source: "github", repo: "a/b" } },
      { name: "dup", source: { source: "github", repo: "c/d" } },
    ]);
    await validateCommand(root);
    expect(process.exitCode).toBe(1);
  });

  it("fails when a plugin entry has no source", async () => {
    const root = newMarketplace([{ name: "nosrc" } as PluginEntry]);
    await validateCommand(root);
    expect(process.exitCode).toBe(1);
  });

  it("fails when a relative source points to a missing directory", async () => {
    const root = newMarketplace([{ name: "gone", source: "./plugins/gone" }]);
    await validateCommand(root);
    expect(process.exitCode).toBe(1);
  });
});

describe("validateCommand — metadata.pluginRoot (B2)", () => {
  function withPlugin(root: string, name: string): void {
    const dir = path.join(root, "plugins", name, ".claude-plugin");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "plugin.json"), JSON.stringify({ name }));
  }

  it("warns when pluginRoot is set and every source starts with ./", async () => {
    const root = newMarketplace([
      { name: "a", source: "./plugins/a" },
      { name: "r", source: { source: "github", repo: "o/r" } },
    ]);
    withPlugin(root, "a");
    const warnings = await warningsOf(() => validateCommand(root));
    expect(warnings.some((w) => w.includes("prefixed by Copilot"))).toBe(true);
    expect(process.exitCode).not.toBe(1);
  });

  it("does not warn while a source still relies on pluginRoot (bare name)", async () => {
    const root = newMarketplace([{ name: "a", source: "a" }]);
    withPlugin(root, "a");
    const warnings = await warningsOf(() => validateCommand(root));
    expect(warnings.some((w) => w.includes("prefixed by Copilot"))).toBe(false);
  });
});

describe("validateCommand — lot 2 checks", () => {
  it("fails on an owner.email Copilot rejects (B12)", async () => {
    const root = newMarketplace();
    const file = path.join(root, ".claude-plugin", "marketplace.json");
    const mp = JSON.parse(fs.readFileSync(file, "utf8"));
    mp.owner.email = "x@localhost";
    fs.writeFileSync(file, JSON.stringify(mp));
    await validateCommand(root);
    expect(process.exitCode).toBe(1);
  });

  it("warns on an invalid author.email in a plugin manifest", async () => {
    const root = newMarketplace([{ name: "a", source: "./plugins/a" }]);
    const dir = path.join(root, "plugins", "a", ".claude-plugin");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "plugin.json"),
      JSON.stringify({ name: "a", author: { name: "x", email: "a@b.c" } }),
    );
    const warnings = await warningsOf(() => validateCommand(root));
    expect(warnings.some((w) => w.includes("author.email"))).toBe(true);
    expect(process.exitCode).not.toBe(1);
  });

  it("fails on a reserved marketplace name variant and a too-long plugin name", async () => {
    const root = newMarketplace([
      { name: "a".repeat(65), source: { source: "github", repo: "o/r" } },
    ]);
    const file = path.join(root, ".claude-plugin", "marketplace.json");
    const mp = JSON.parse(fs.readFileSync(file, "utf8"));
    mp.name = "claude.code.plugins";
    fs.writeFileSync(file, JSON.stringify(mp));
    const errors = vi.spyOn(p.log, "error").mockImplementation(() => {});
    await validateCommand(root);
    const messages = errors.mock.calls.map((c) => String(c[0]));
    expect(messages.some((m) => m.includes("reserved"))).toBe(true);
    expect(messages.some((m) => m.includes("65 characters"))).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  it("points legacy metadata.targets to agmk.json and `agmk repair`", async () => {
    const root = newMarketplace();
    const file = path.join(root, ".claude-plugin", "marketplace.json");
    const mp = JSON.parse(fs.readFileSync(file, "utf8"));
    mp.metadata = { targets: ["claude-code"] };
    fs.writeFileSync(file, JSON.stringify(mp));
    const warnings = await warningsOf(() => validateCommand(root));
    expect(
      warnings.some(
        (w) => w.includes("metadata.targets") && w.includes("agmk repair"),
      ),
    ).toBe(true);
  });

  it("reports an invalid catalog with its line and column", async () => {
    const root = newMarketplace();
    fs.writeFileSync(
      path.join(root, ".claude-plugin", "marketplace.json"),
      '{\n  "name": "x"\n  "plugins": []\n}\n',
    );
    const errors = vi.spyOn(p.log, "error").mockImplementation(() => {});
    await validateCommand(root);
    expect(
      errors.mock.calls.some((c) => /line 3, column \d+/.test(String(c[0]))),
    ).toBe(true);
    expect(process.exitCode).toBe(1);
  });
});

describe("validateCommand — Agent Plugins and plugin files (lot 4)", () => {
  function pluginWith(root: string, files: Record<string, string>): void {
    for (const [rel, content] of Object.entries(files)) {
      const abs = path.join(root, "plugins", "a", rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    }
  }

  it("fails on an unsupported Agent Plugins version", async () => {
    const root = newMarketplace([{ name: "a", source: "./plugins/a" }]);
    pluginWith(root, {
      ".claude-plugin/plugin.json": '{"name":"a"}',
      "plugin.json": JSON.stringify({
        $schema: "https://agent-plugins.org/schemas/9.9.9/plugin.schema.json",
        name: "a",
      }),
    });
    const errors = vi.spyOn(p.log, "error").mockImplementation(() => {});
    await validateCommand(root);
    expect(process.exitCode).toBe(1);
    expect(
      errors.mock.calls.some((c) =>
        String(c[0]).includes("unsupported Agent Plugins version 9.9.9"),
      ),
    ).toBe(true);
  });

  it("fails on an invalid frontmatter", async () => {
    const root = newMarketplace([{ name: "a", source: "./plugins/a" }]);
    pluginWith(root, {
      ".claude-plugin/plugin.json": '{"name":"a"}',
      "commands/c.md": '---\ndescription: "say "hi""\n---\n',
    });
    await validateCommand(root);
    expect(process.exitCode).toBe(1);
  });

  it("accepts a plugin that only has an Agent Plugins plugin.json", async () => {
    const root = newMarketplace([{ name: "a", source: "./plugins/a" }]);
    pluginWith(root, {
      "plugin.json": JSON.stringify({
        $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
        name: "a",
      }),
    });
    await validateCommand(root);
    expect(process.exitCode).not.toBe(1);
  });
});
