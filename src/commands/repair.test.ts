import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import YAML from "yaml";
import { agmkVersion, packageRoot } from "../lib/fsutils.js";
import { isGitAvailable } from "../lib/git.js";
import { notHeld, type ReportedFinding } from "../lib/repair.js";
import { repairManifest } from "../lib/rules/r04-invalid-manifest.js";
import { repairFrontmatter } from "../lib/rules/r05-frontmatter.js";
import { repairCommand } from "./repair.js";

const FIXTURES = path.join(packageRoot(), "test", "fixtures", "repair");
const VERSION = agmkVersion();

const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});
afterEach(() => {
  process.exitCode = 0;
  vi.restoreAllMocks();
});

/** Quiet the CLI output during the tests. */
function silence(): void {
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
}

/**
 * Copy a fixture tree to a temporary directory, with the modes of a fresh
 * checkout of 100644 files (the fixtures live in git as 100644).
 */
function copyFixture(src: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-repair-"));
  tmpDirs.push(dir);
  fs.cpSync(src, dir, { recursive: true });
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else fs.chmodSync(abs, 0o644);
    }
  };
  walk(dir);
  return dir;
}

/** rel path → content, without the backups. */
function tree(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      const rel = path.relative(root, abs).split(path.sep).join("/");
      if (rel === ".agmk" || rel === ".git") continue;
      if (e.isDirectory()) walk(abs);
      else out.set(rel, fs.readFileSync(abs, "utf8"));
    }
  };
  walk(root);
  return out;
}

function expectedTree(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [rel, content] of tree(dir)) {
    out.set(rel, content.replaceAll("{{agmkVersion}}", VERSION));
  }
  return out;
}

interface FixtureArgs {
  unsafe?: boolean;
  spec?: string;
}

function argsOf(fixture: string): FixtureArgs {
  const file = path.join(FIXTURES, fixture, "args.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
}

const ruleFixtures = fs
  .readdirSync(FIXTURES)
  .filter((d) => fs.existsSync(path.join(FIXTURES, d, "broken")))
  .sort();
const untouchedFixtures = fs
  .readdirSync(path.join(FIXTURES, "untouched"))
  .sort();

describe("repair rules R04 and R05 (ported from the prototype)", () => {
  it("R05 re-quotes a skill description with inner quotes", () => {
    const md =
      '---\nname: my-skill\ndescription: "Fait X: "quoted" et \\ backslash Describe here."\n---\n# Body\n';
    const r = repairFrontmatter(md);
    expect(r.status).toBe("fixed");
    const fm = YAML.parse(r.md.split("---")[1] as string);
    expect(fm.description).toBe(
      'Fait X: "quoted" et \\ backslash Describe here.',
    );
    expect(repairFrontmatter(r.md).status).toBe("ok");
  });

  it("R05 keeps booleans and lists, and leaves YAML lists to the user", () => {
    const r = repairFrontmatter(
      "---\ndescription: Does X: when Y\nargument-hint: [target]\ndisable-model-invocation: true\n---\nBody\n",
    );
    expect(r.status).toBe("fixed");
    const fm = YAML.parse(r.md.split("---")[1] as string);
    expect(fm["disable-model-invocation"]).toBe(true);
    expect(fm["argument-hint"]).toEqual(["target"]);
    expect(fm.description).toBe("Does X: when Y");
    expect(
      repairFrontmatter(
        "---\nname: a\ndescription: Bad: x\nallowed-tools:\n  - Read\n---\n",
      ).status,
    ).toBe("manual");
    expect(
      repairFrontmatter("---\nname: a\ndescription: ok\n---\n").status,
    ).toBe("ok");
  });

  it("R05 does not interpret $-patterns", () => {
    const r = repairFrontmatter(
      '---\nname: a\ndescription: "Use $& and $1: "x""\n---\n',
    );
    expect(r.status).toBe("fixed");
    expect(YAML.parse(r.md.split("---")[1] as string).description).toBe(
      'Use $& and $1: "x"',
    );
  });

  it("R04 rebuilds a template-shaped manifest and keeps the values", () => {
    const broken =
      '{\n  "name": "my-skill",\n  "version": "0.1.0",\n  "description": "Fait X: "quoted" et \\ backslash",\n  "author": {\n    "name": "Équipe "Core" \\ R&D"\n  }\n}\n';
    const r = repairManifest(broken);
    expect(r.status).toBe("fixed");
    const j = JSON.parse(r.text);
    expect(j.description).toBe('Fait X: "quoted" et \\ backslash');
    expect(j.author.name).toBe('Équipe "Core" \\ R&D');
    expect(repairManifest(r.text).status).toBe("ok");
    expect(
      repairManifest(
        '{\n  "name": "x",\n  "description": "a "b"",\n  "keywords": ["k"]\n}\n',
      ).status,
    ).toBe("manual");
  });
});

describe("repair --apply on the rule fixtures (broken → expected)", () => {
  it.each(ruleFixtures)("%s", async (fixture) => {
    silence();
    const dir = copyFixture(path.join(FIXTURES, fixture, "broken"));
    const args = argsOf(fixture);
    await repairCommand(dir, { apply: true, force: true, ...args });
    expect(process.exitCode).toBe(0);
    expect(tree(dir)).toEqual(
      expectedTree(path.join(FIXTURES, fixture, "expected")),
    );
    if (fixture === "R06" && process.platform !== "win32") {
      const mode = fs.statSync(
        path.join(dir, "plugins", "h", "scripts", "h.sh"),
      ).mode;
      expect(mode & 0o111).not.toBe(0);
    }

    // Idempotence: a second --apply changes nothing and exits 0.
    const before = tree(dir);
    const backups = fs.existsSync(path.join(dir, ".agmk", "backup"))
      ? fs.readdirSync(path.join(dir, ".agmk", "backup"))
      : [];
    process.exitCode = 0;
    await repairCommand(dir, { apply: true, force: true, ...args });
    expect(process.exitCode).toBe(0);
    expect(tree(dir)).toEqual(before);
    const backupsAfter = fs.existsSync(path.join(dir, ".agmk", "backup"))
      ? fs.readdirSync(path.join(dir, ".agmk", "backup"))
      : [];
    expect(backupsAfter).toEqual(backups);
  });
});

describe("repair --apply leaves these cases untouched", () => {
  it.each(untouchedFixtures)("%s", async (fixture) => {
    silence();
    const input = path.join(FIXTURES, "untouched", fixture, "input");
    const dir = copyFixture(input);
    const argsFile = path.join(FIXTURES, "untouched", fixture, "args.json");
    const args = fs.existsSync(argsFile)
      ? JSON.parse(fs.readFileSync(argsFile, "utf8"))
      : {};
    await repairCommand(dir, { apply: true, force: true, ...args });
    expect(tree(dir)).toEqual(tree(input));
    expect(fs.existsSync(path.join(dir, ".agmk"))).toBe(false);
    if (fixture === "R06-interpreter" && process.platform !== "win32") {
      const mode = fs.statSync(
        path.join(dir, "plugins", "h", "scripts", "x.sh"),
      ).mode;
      expect(mode & 0o777).toBe(0o644);
    }
  });
});

describe("repair on the marketplace generated by agmk 0.10.0 with trap values", () => {
  const FIXTURE = path.join(FIXTURES, "pieges-0.10.0");
  const claude = (() => {
    try {
      execFileSync("claude", ["--version"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  })();

  async function repaired(): Promise<string> {
    silence();
    const dir = copyFixture(FIXTURE);
    await repairCommand(dir, { apply: true, force: true });
    expect(process.exitCode).toBe(0);
    return dir;
  }

  it("leaves only parseable JSON and strict-YAML frontmatters", async () => {
    const dir = await repaired();
    for (const [rel, content] of tree(dir)) {
      if (rel.endsWith(".json")) {
        expect(() => JSON.parse(content), rel).not.toThrow();
      }
      if (
        /\/(skills\/[^/]+\/SKILL|agents\/[^/]+|commands\/[^/]+)\.md$/.test(rel)
      ) {
        const m = content.match(/^---\n([\s\S]*?)\n---/);
        expect(m, rel).not.toBeNull();
        const fm = YAML.parse(m?.[1] as string, { strict: true });
        expect(String(fm.description), rel).toContain(
          'Fait X: "quoted" et \\ backslash',
        );
      }
    }
    const manifest = JSON.parse(
      fs.readFileSync(
        path.join(dir, "plugins", "p-skill", ".claude-plugin", "plugin.json"),
        "utf8",
      ),
    );
    expect(manifest.author.name).toBe('Équipe "Core" \\ R&D');
  });

  it("is idempotent", async () => {
    const dir = await repaired();
    const before = tree(dir);
    await repairCommand(dir, { apply: true, force: true });
    expect(process.exitCode).toBe(0);
    expect(tree(dir)).toEqual(before);
  });

  it.skipIf(!claude)(
    claude
      ? "passes `claude plugin validate --strict` on the marketplace and every plugin"
      : "passes `claude plugin validate --strict` (skipped: `claude` CLI not found in PATH)",
    async () => {
      const dir = await repaired();
      const targets = [
        dir,
        ...fs
          .readdirSync(path.join(dir, "plugins"), { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => path.join(dir, "plugins", e.name)),
      ];
      for (const target of targets) {
        try {
          execFileSync("claude", ["plugin", "validate", target, "--strict"], {
            stdio: "pipe",
          });
        } catch (err) {
          const e = err as { stdout?: Buffer; stderr?: Buffer };
          throw new Error(
            `claude plugin validate --strict ${target}:\n${e.stdout ?? ""}${e.stderr ?? ""}`,
          );
        }
      }
    },
    180_000,
  );

  it("reports the plan as JSON (snapshot)", async () => {
    const dir = copyFixture(FIXTURE);
    let out = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
    await repairCommand(dir, { json: true });
    expect(process.exitCode).toBe(1);
    // Normalized: the version, and V8's wording of JSON errors (Node 22/24).
    const report = JSON.parse(
      out
        .replaceAll(VERSION, "<version>")
        .replace(/(invalid JSON at line \d+, column \d+) \([^)]*\)/g, "$1"),
    );
    expect(report.version).toBe(1);
    expect(report.summary).toEqual({ fixed: 0, remaining: 21 });
    expect(report).toMatchSnapshot();
    // The dry run wrote nothing.
    expect(tree(dir)).toEqual(tree(FIXTURE));
  });
});

describe("repair — guards and exit codes", () => {
  const brokenR04 = path.join(FIXTURES, "R04", "broken");

  it("refuses --apply outside git without --force", async () => {
    silence();
    const dir = copyFixture(brokenR04);
    await repairCommand(dir, { apply: true });
    expect(process.exitCode).toBe(1);
    expect(tree(dir)).toEqual(tree(brokenR04));
  });

  it("backs up the changed files outside git", async () => {
    silence();
    const dir = copyFixture(brokenR04);
    await repairCommand(dir, { apply: true, force: true });
    const backups = fs.readdirSync(path.join(dir, ".agmk", "backup"));
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(/^\d{8}T\d{6}Z$/);
    const saved = path.join(
      dir,
      ".agmk",
      "backup",
      backups[0] as string,
      "plugins",
      "x",
      ".claude-plugin",
      "plugin.json",
    );
    expect(fs.readFileSync(saved, "utf8")).toBe(
      fs.readFileSync(
        path.join(brokenR04, "plugins", "x", ".claude-plugin", "plugin.json"),
        "utf8",
      ),
    );
  });

  const git = (cwd: string, args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.email=t@e.co", "-c", "user.name=t", ...args],
      { cwd, stdio: ["ignore", "pipe", "pipe"] },
    ).toString();

  it.skipIf(!isGitAvailable())(
    "refuses --apply on a modified git tree without --force, applies on a clean one without backup",
    async () => {
      silence();
      const dir = copyFixture(path.join(FIXTURES, "R06", "broken"));
      git(dir, ["init", "-q"]);
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-q", "-m", "init"]);
      fs.writeFileSync(path.join(dir, "notes.txt"), "wip\n");
      await repairCommand(dir, { apply: true });
      expect(process.exitCode).toBe(1);

      fs.rmSync(path.join(dir, "notes.txt"));
      process.exitCode = 0;
      await repairCommand(dir, { apply: true });
      expect(process.exitCode).toBe(0);
      expect(fs.existsSync(path.join(dir, ".agmk"))).toBe(false);
      // The git index now records the script as executable.
      expect(git(dir, ["ls-files", "-s", "plugins/h/scripts/h.sh"])).toMatch(
        /^100755 /,
      );
    },
  );

  it("dry run: exit 1 when something is found, writes nothing", async () => {
    silence();
    const dir = copyFixture(brokenR04);
    await repairCommand(dir, {});
    expect(process.exitCode).toBe(1);
    expect(tree(dir)).toEqual(tree(brokenR04));
  });

  it("--only and --skip restrict the rules", async () => {
    silence();
    const dir = copyFixture(brokenR04);
    await repairCommand(dir, { only: "R07" });
    expect(process.exitCode).toBe(0);
    await repairCommand(dir, { skip: "R04" });
    expect(process.exitCode).toBe(0);
  });

  it("rejects an unknown rule, an unsupported --spec, and --apply with --check", async () => {
    silence();
    const dir = copyFixture(brokenR04);
    for (const opts of [
      { only: "R99" },
      { spec: "9.9.9" },
      { apply: true, check: true },
    ]) {
      process.exitCode = 0;
      await repairCommand(dir, opts);
      expect(process.exitCode, JSON.stringify(opts)).toBe(1);
    }
  });

  it("--check fails on errors only", async () => {
    silence();
    const broken = copyFixture(brokenR04);
    await repairCommand(broken, { check: true });
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    const warnOnly = copyFixture(path.join(FIXTURES, "R03", "broken"));
    await repairCommand(warnOnly, { check: true });
    expect(process.exitCode).toBe(0);
  });

  it("detects a safe correction that did not hold (exit 2)", () => {
    const fixed: ReportedFinding = {
      rule: "R04",
      severity: "error",
      file: "plugins/x/.claude-plugin/plugin.json",
      message: "m",
      fixable: "safe",
      action: "fixed",
    };
    expect(notHeld([fixed], [{ ...fixed, action: "planned" }])).toHaveLength(1);
    expect(notHeld([fixed], [])).toEqual([]);
    expect(
      notHeld(
        [{ ...fixed, fixable: "unsafe" }],
        [{ ...fixed, fixable: "unsafe" }],
      ),
    ).toEqual([]);
  });
});
