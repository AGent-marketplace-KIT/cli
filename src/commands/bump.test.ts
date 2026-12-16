import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { isGitAvailable } from "../lib/git.js";
import { readMarketplace, writeMarketplace } from "../lib/marketplace.js";
import { bumpCommand } from "./bump.js";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});
afterEach(() => {
  process.exitCode = 0;
  vi.unstubAllEnvs();
});

function git(cwd: string, args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=t@e.co", "-c", "user.name=t", ...args],
    { cwd, stdio: ["ignore", "pipe", "pipe"] },
  )
    .toString()
    .trim();
}

function writeManifest(root: string, name: string, content: string): void {
  const dir = path.join(root, "plugins", name, ".claude-plugin");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "plugin.json"), content);
}

/** A committed marketplace with two plugins (and optionally a broken one). */
function newRepo(withBroken = false): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-bump-"));
  tmpDirs.push(root);
  writeMarketplace(root, {
    name: "m",
    owner: { name: "o" },
    plugins: [
      { name: "a", source: "./plugins/a", version: "1.0.0" },
      { name: "b", source: "./plugins/b", version: "1.0.0" },
    ],
  });
  writeManifest(root, "a", JSON.stringify({ name: "a", version: "1.0.0" }));
  writeManifest(root, "b", JSON.stringify({ name: "b", version: "1.0.0" }));
  if (withBroken) writeManifest(root, "z", '{ "name": "z", }');
  fs.writeFileSync(path.join(root, "notes.txt"), "v1\n");
  git(root, ["init", "-q", "--initial-branch=main"]);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "feat: init"]);
  return root;
}

describe("bumpCommand", () => {
  it.skipIf(!isGitAvailable())(
    "bumps the manifest and the catalog",
    async () => {
      const root = newRepo();
      await bumpCommand(root, "a", "minor");
      expect(
        JSON.parse(
          fs.readFileSync(
            path.join(root, "plugins", "a", ".claude-plugin", "plugin.json"),
            "utf8",
          ),
        ).version,
      ).toBe("1.1.0");
      expect(readMarketplace(root).plugins[0]?.version).toBe("1.1.0");
    },
  );

  it.skipIf(!isGitAvailable())(
    "--tag commits only the files it changed",
    async () => {
      // `bump --tag` runs its own `git commit`, which inherits this process's
      // environment: give it an identity, as CI runners have none configured.
      vi.stubEnv("GIT_AUTHOR_NAME", "t");
      vi.stubEnv("GIT_AUTHOR_EMAIL", "t@e.co");
      vi.stubEnv("GIT_COMMITTER_NAME", "t");
      vi.stubEnv("GIT_COMMITTER_EMAIL", "t@e.co");
      const root = newRepo();
      fs.writeFileSync(path.join(root, "notes.txt"), "work in progress\n");
      fs.writeFileSync(path.join(root, "untracked.txt"), "x\n");
      await bumpCommand(root, "a", "patch", { tag: true });
      const committed = git(root, [
        "show",
        "--name-only",
        "--format=",
        "HEAD",
      ]).split("\n");
      expect(committed).toContain(".claude-plugin/marketplace.json");
      expect(committed).toContain("plugins/a/.claude-plugin/plugin.json");
      expect(committed).toContain("plugins/a/CHANGELOG.md");
      expect(committed).not.toContain("notes.txt");
      expect(committed).not.toContain("untracked.txt");
      expect(git(root, ["tag", "--list"])).toBe("a@1.0.1");
      // The unrelated change is still pending in the working tree.
      expect(git(root, ["status", "--porcelain"])).toContain("notes.txt");
    },
  );

  it.skipIf(!isGitAvailable())(
    "bumps a valid plugin even when another manifest is broken, then exits 1",
    async () => {
      const root = newRepo(true);
      await bumpCommand(root, "b", "major");
      expect(readMarketplace(root).plugins[1]?.version).toBe("2.0.0");
      expect(process.exitCode).toBe(1);
    },
  );
});

describe("bumpCommand — portable plugin", () => {
  it.skipIf(!isGitAvailable())(
    "updates the version in both manifests",
    async () => {
      const root = newRepo();
      const ap = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
      fs.writeFileSync(
        path.join(root, "plugins", "a", "plugin.json"),
        JSON.stringify({ $schema: ap, name: "a", version: "1.0.0" }),
      );
      await bumpCommand(root, "a", "minor");
      const read = (...parts: string[]) =>
        JSON.parse(fs.readFileSync(path.join(root, ...parts), "utf8"));
      expect(
        read("plugins", "a", ".claude-plugin", "plugin.json").version,
      ).toBe("1.1.0");
      expect(read("plugins", "a", "plugin.json").version).toBe("1.1.0");
    },
  );
});
