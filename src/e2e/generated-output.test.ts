import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import YAML from "yaml";
import { addPlugin } from "../commands/add.js";
import { initCommand } from "../commands/init.js";
import { repairCommand } from "../commands/repair.js";
import { PLUGIN_TEMPLATES } from "../lib/constants.js";

/**
 * Non-regression for everything agmk generates: a marketplace scaffolded with
 * "trap" values (quotes, backslashes, `: `, `#`, non-ASCII) and one plugin per
 * built-in template must only contain parseable JSON and strict-YAML
 * frontmatters, and pass the official validator when it is installed.
 */

const OWNER = 'Équipe "Core" \\ R&D';
const DESCRIPTION = 'Fait X: "quoted" et \\ backslash #tag';

function hasClaude(): boolean {
  try {
    execFileSync("claude", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(abs));
    else out.push(abs);
  }
  return out;
}

function isComponentMarkdown(rel: string): boolean {
  const posix = rel.split(path.sep).join("/");
  return (
    /\/skills\/[^/]+\/SKILL\.md$/.test(posix) ||
    /\/agents\/[^/]+\.md$/.test(posix) ||
    /\/commands\/[^/]+\.md$/.test(posix)
  );
}

let root: string;
const pluginNames = PLUGIN_TEMPLATES.map((t) => `trap-${t}`);

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-e2e-"));
  await initCommand(root, {
    yes: true,
    name: "trap-market",
    owner: OWNER,
    description: DESCRIPTION,
    ci: "github",
  });
  for (const template of PLUGIN_TEMPLATES) {
    await addPlugin(root, template, `trap-${template}`, {
      description: DESCRIPTION,
      interactive: false,
    });
  }
  expect(process.exitCode).not.toBe(1);
});

afterAll(() => {
  process.exitCode = 0;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("generated output with trap values", () => {
  it("registers one plugin per built-in template", () => {
    const mp = JSON.parse(
      fs.readFileSync(
        path.join(root, ".claude-plugin", "marketplace.json"),
        "utf8",
      ),
    );
    expect(mp.owner.name).toBe(OWNER);
    expect(mp.plugins.map((e: { name: string }) => e.name).sort()).toEqual(
      [...pluginNames].sort(),
    );
  });

  it("only writes JSON files that parse", () => {
    const jsonFiles = walk(root).filter((f) => f.endsWith(".json"));
    expect(jsonFiles.length).toBeGreaterThan(5);
    for (const file of jsonFiles) {
      expect(
        () => JSON.parse(fs.readFileSync(file, "utf8")),
        file,
      ).not.toThrow();
    }
  });

  it("keeps the trap values verbatim in every plugin manifest", () => {
    for (const name of pluginNames) {
      const manifest = JSON.parse(
        fs.readFileSync(
          path.join(root, "plugins", name, ".claude-plugin", "plugin.json"),
          "utf8",
        ),
      );
      expect(manifest.description).toBe(DESCRIPTION);
      expect(manifest.author.name).toBe(OWNER);
    }
  });

  it("only writes frontmatters that parse as strict YAML", () => {
    const mdFiles = walk(root).filter((f) =>
      isComponentMarkdown(path.relative(root, f)),
    );
    expect(mdFiles).toHaveLength(3); // skill, agent, command
    for (const file of mdFiles) {
      const md = fs.readFileSync(file, "utf8");
      const m = md.match(/^---\n([\s\S]*?)\n---(\n|$)/);
      expect(m, file).not.toBeNull();
      const fm = YAML.parse(m?.[1] as string, { strict: true });
      expect(fm.description, file).toBe(DESCRIPTION);
    }
  });

  const claude = hasClaude();
  it.skipIf(!claude)(
    claude
      ? "passes `claude plugin validate` on the marketplace and every plugin"
      : "passes `claude plugin validate` (skipped: `claude` CLI not found in PATH)",
    () => {
      const targets = [
        root,
        ...pluginNames.map((n) => path.join(root, "plugins", n)),
      ];
      for (const target of targets) {
        try {
          execFileSync("claude", ["plugin", "validate", target], {
            stdio: "pipe",
          });
        } catch (err) {
          const e = err as { stdout?: Buffer; stderr?: Buffer };
          throw new Error(
            `claude plugin validate ${target} failed:\n${e.stdout?.toString() ?? ""}${e.stderr?.toString() ?? ""}`,
          );
        }
      }
    },
    180_000,
  );

  it("has nothing to repair, and `repair --apply` changes nothing", async () => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const snapshot = () =>
      walk(root).map((f) => [f, fs.readFileSync(f, "utf8")] as const);
    const before = snapshot();
    process.exitCode = 0;
    await repairCommand(root, { spec: "1.0.0" });
    expect(process.exitCode).toBe(0);
    await repairCommand(root, { apply: true });
    expect(process.exitCode).toBe(0);
    expect(snapshot()).toEqual(before);
    vi.restoreAllMocks();
  });
});
