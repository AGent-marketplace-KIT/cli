import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { addPlugin } from "./add.js";
import { initCommand } from "./init.js";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});
afterEach(() => {
  process.exitCode = 0;
});

function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-init-"));
  tmpDirs.push(d);
  return d;
}

describe("initCommand --plugin (standalone plugin)", () => {
  it("scaffolds a plugin directory with no marketplace", async () => {
    const dir = path.join(tmp(), "my-skill");
    await initCommand(dir, {
      plugin: "skill",
      name: "my-skill",
      description: "std",
      owner: "Jane",
      yes: true,
    });

    const manifestPath = path.join(dir, ".claude-plugin", "plugin.json");
    expect(fs.existsSync(manifestPath)).toBe(true);
    expect(
      fs.existsSync(path.join(dir, ".claude-plugin", "marketplace.json")),
    ).toBe(false);
    expect(
      fs.existsSync(path.join(dir, "skills", "my-skill", "SKILL.md")),
    ).toBe(true);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    expect(manifest.name).toBe("my-skill");
    expect(manifest.description).toBe("std");
    expect(manifest.author.name).toBe("Jane");
    expect(process.exitCode).not.toBe(1);
  });

  it("refuses to overwrite an existing plugin", async () => {
    const dir = path.join(tmp(), "x");
    await initCommand(dir, {
      plugin: "skill",
      name: "x",
      description: "d",
      yes: true,
    });
    process.exitCode = 0;
    await initCommand(dir, {
      plugin: "command",
      name: "x",
      description: "d",
      yes: true,
    });
    expect(process.exitCode).toBe(1);
  });

  it("does not create a nested repo when scaffolded inside an existing one", async () => {
    const repo = tmp();
    fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
    const inside = path.join(repo, "plugins", "inside");
    await initCommand(inside, {
      plugin: "skill",
      name: "inside",
      description: "d",
      yes: true,
    });
    expect(
      fs.existsSync(path.join(inside, ".claude-plugin", "plugin.json")),
    ).toBe(true);
    expect(fs.existsSync(path.join(inside, ".git"))).toBe(false);
  });
});

const PKG_VERSION = (
  JSON.parse(
    fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  ) as { version: string }
).version;

const read = (...parts: string[]) =>
  fs.readFileSync(path.join(...parts), "utf8");

describe("initCommand — generated CI (B1)", () => {
  it("runs the scoped package at the exact current version (GitHub)", async () => {
    const dir = tmp();
    await initCommand(dir, { yes: true, name: "mk", ci: "github" });
    const wf = read(dir, ".github", "workflows", "validate.yml");
    expect(wf).toContain(`npx --yes @agmkit/cli@${PKG_VERSION} repair --check`);
    expect(wf).toContain(`npx --yes @agmkit/cli@${PKG_VERSION} build --check`);
    expect(wf).not.toContain("npx --yes agmk");
    expect(wf).toContain("node-version: 24");
  });

  it("runs the scoped package at the exact current version (GitLab)", async () => {
    const dir = tmp();
    await initCommand(dir, { yes: true, name: "mk", ci: "gitlab" });
    const ci = read(dir, ".gitlab-ci.yml");
    expect(ci).toContain(`npx --yes @agmkit/cli@${PKG_VERSION} repair --check`);
    expect(ci).not.toContain("npx --yes agmk");
  });
});

describe("initCommand — catalog (B2)", () => {
  it("does not write metadata.pluginRoot", async () => {
    const dir = tmp();
    await initCommand(dir, { yes: true, name: "mk" });
    const mp = JSON.parse(read(dir, ".claude-plugin", "marketplace.json"));
    expect(mp.metadata).toBeDefined();
    expect(mp.metadata.pluginRoot).toBeUndefined();
    expect(fs.existsSync(path.join(dir, "plugins"))).toBe(true);
  });
});

describe("initCommand — existing marketplace (B6)", () => {
  async function marketplaceWithTwoPlugins(): Promise<string> {
    const dir = tmp();
    await initCommand(dir, { yes: true, name: "mk", owner: "Me" });
    const catalogPath = path.join(dir, ".claude-plugin", "marketplace.json");
    const mp = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
    mp.plugins = [
      { name: "a", source: "./plugins/a" },
      { name: "b", source: { source: "github", repo: "o/b" } },
    ];
    fs.writeFileSync(catalogPath, JSON.stringify(mp, null, 2));
    process.exitCode = 0;
    return dir;
  }

  it("refuses to run over an existing catalog without --force", async () => {
    const dir = await marketplaceWithTwoPlugins();
    const catalogPath = path.join(dir, ".claude-plugin", "marketplace.json");
    const before = fs.readFileSync(catalogPath);
    await initCommand(dir, { yes: true });
    expect(process.exitCode).toBe(1);
    expect(fs.readFileSync(catalogPath).equals(before)).toBe(true);
  });

  it("with --force keeps the plugin entries and never overwrites user files", async () => {
    const dir = await marketplaceWithTwoPlugins();
    const readme = "# My hand-written README\n";
    fs.writeFileSync(path.join(dir, "README.md"), readme);
    fs.writeFileSync(path.join(dir, "AGENTS.md"), "custom agents\n");
    fs.writeFileSync(path.join(dir, ".gitignore"), "dist\n*.log");
    await initCommand(dir, { yes: true, force: true, name: "mk2" });
    expect(process.exitCode).not.toBe(1);
    expect(read(dir, "README.md")).toBe(readme);
    expect(read(dir, "AGENTS.md")).toBe("custom agents\n");
    // Only the missing lines are appended.
    expect(read(dir, ".gitignore")).toBe(
      "dist\n*.log\nnode_modules/\n.DS_Store\n",
    );
    const mp = JSON.parse(read(dir, ".claude-plugin", "marketplace.json"));
    expect(mp.name).toBe("mk2");
    expect(mp.plugins.map((e: { name: string }) => e.name)).toEqual(["a", "b"]);
  });
});

describe("initCommand — team settings source (B15)", () => {
  it("uses a git source for a non-GitHub forge", async () => {
    const dir = tmp();
    await initCommand(dir, {
      yes: true,
      name: "mk",
      repo: "git@gitlab.example.com:team/mk.git",
    });
    const team = JSON.parse(read(dir, "examples", "team-settings.json"));
    expect(team.extraKnownMarketplaces.mk.source).toEqual({
      source: "git",
      url: "https://gitlab.example.com/team/mk.git",
    });
    expect(read(dir, "README.md")).toContain('"source": "git"');
    expect(read(dir, "README.md")).not.toContain('"source": "url"');
  });

  it("uses a git placeholder when there is no remote", async () => {
    const dir = tmp();
    await initCommand(dir, { yes: true, name: "mk" });
    const team = JSON.parse(read(dir, "examples", "team-settings.json"));
    expect(team.extraKnownMarketplaces.mk.source.source).toBe("git");
  });

  it("keeps the github shorthand on github.com", async () => {
    const dir = tmp();
    await initCommand(dir, {
      yes: true,
      name: "mk",
      repo: "https://github.com/acme/mk.git",
    });
    const team = JSON.parse(read(dir, "examples", "team-settings.json"));
    expect(team.extraKnownMarketplaces.mk.source).toEqual({
      source: "github",
      repo: "acme/mk",
    });
  });
});

describe("initCommand --plugin — user input is escaped (B3)", () => {
  it("keeps quotes and backslashes in the manifest", async () => {
    const dir = path.join(tmp(), "p");
    const description = 'Fait X: "quoted" et \\ backslash';
    const owner = 'Équipe "Core" \\ R&D';
    await initCommand(dir, {
      plugin: "skill",
      name: "p",
      description,
      owner,
      yes: true,
    });
    const manifest = JSON.parse(read(dir, ".claude-plugin", "plugin.json"));
    expect(manifest.description).toBe(description);
    expect(manifest.author.name).toBe(owner);
  });
});

describe("initCommand — agmk.json (lot 2)", () => {
  it("writes agmk settings to agmk.json, not to the catalog", async () => {
    const dir = tmp();
    await initCommand(dir, {
      yes: true,
      name: "mk",
      description: "My plugins",
      agents: "claude-code,codex",
    });
    const mp = JSON.parse(read(dir, ".claude-plugin", "marketplace.json"));
    expect(mp.metadata).toEqual({ version: "1.0.0" });
    expect(mp.description).toBe("My plugins");
    expect(JSON.parse(read(dir, "agmk.json"))).toEqual({
      pluginRoot: "./plugins",
      targets: ["claude-code", "codex"],
    });
  });

  it("rejects an invalid --email", async () => {
    const dir = tmp();
    await initCommand(dir, { yes: true, name: "mk", email: "a@b.c" });
    expect(process.exitCode).toBe(1);
    expect(fs.existsSync(path.join(dir, ".claude-plugin"))).toBe(false);
  });

  it("rejects a reserved marketplace name variant", async () => {
    const dir = tmp();
    await initCommand(dir, { yes: true, name: "claudeai-tools" });
    expect(process.exitCode).toBe(1);
  });

  const claude = (() => {
    try {
      execFileSync("claude", ["--version"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  })();
  it.skipIf(!claude)(
    claude
      ? "generates a catalog that passes `claude plugin validate --strict` once it has a plugin"
      : "passes `claude plugin validate --strict` (skipped: `claude` CLI not found in PATH)",
    async () => {
      const dir = tmp();
      await initCommand(dir, {
        yes: true,
        name: "mk",
        owner: "Ada",
        email: "ada@example.com",
        description: "My plugins",
        agents: "claude-code,copilot,codex,cursor",
      });
      // An empty catalog always warns ("Marketplace has no plugins defined").
      await addPlugin(dir, "skill", "s", {
        description: "Does S.",
        interactive: false,
      });
      const out = execFileSync(
        "claude",
        ["plugin", "validate", dir, "--strict"],
        { stdio: ["ignore", "pipe", "pipe"] },
      ).toString();
      expect(out).not.toMatch(/warning/i);
    },
    60_000,
  );
});
