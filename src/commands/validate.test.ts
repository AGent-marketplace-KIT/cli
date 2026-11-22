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
    expect(warnings.some((w) => w.includes("metadata.pluginRoot"))).toBe(true);
    expect(process.exitCode).not.toBe(1);
  });

  it("does not warn while a source still relies on pluginRoot (bare name)", async () => {
    const root = newMarketplace([{ name: "a", source: "a" }]);
    withPlugin(root, "a");
    const warnings = await warningsOf(() => validateCommand(root));
    expect(warnings.some((w) => w.includes("metadata.pluginRoot"))).toBe(false);
  });
});
