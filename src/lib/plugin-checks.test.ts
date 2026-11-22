import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { AP_MCP_SCHEMA, AP_PLUGIN_SCHEMA } from "./agent-plugins.js";
import { isGitAvailable } from "./git.js";
import {
  checkAgentPlugins,
  checkFrontmatters,
  checkHookScripts,
  checkSkills,
  hookScripts,
  parseFrontmatter,
} from "./plugin-checks.js";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

/** A plugin fixture: relative path → content (objects are JSON-encoded). */
function fixture(files: Record<string, string | object>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-checks-"));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(
      abs,
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return dir;
}

const levels = (checks: { level: string }[]) => checks.map((c) => c.level);
const ROOT = { $schema: AP_PLUGIN_SCHEMA, name: "p", version: "0.1.0" };
const MCP = {
  $schema: AP_MCP_SCHEMA,
  mcpServers: { p: { type: "stdio", command: "node", args: ["./s.mjs"] } },
};

describe("checkAgentPlugins — root plugin.json", () => {
  it("accepts a valid portable plugin", () => {
    const dir = fixture({ "plugin.json": ROOT, "mcp.json": MCP });
    expect(checkAgentPlugins(dir, { name: "p" })).toEqual([]);
  });

  it("errors on an unsupported Agent Plugins version", () => {
    const dir = fixture({
      "plugin.json": {
        ...ROOT,
        $schema: "https://agent-plugins.org/schemas/9.9.9/plugin.schema.json",
      },
    });
    const checks = checkAgentPlugins(dir, { name: "p" });
    expect(levels(checks)).toEqual(["error"]);
    expect(checks[0]?.message).toMatch(
      /unsupported Agent Plugins version 9\.9\.9/,
    );
  });

  it("warns on an unknown field, errors on other violations", () => {
    expect(
      levels(
        checkAgentPlugins(
          fixture({ "plugin.json": { ...ROOT, skills: "x" } }),
          {
            name: "p",
          },
        ),
      ),
    ).toEqual(["warn"]);
    expect(
      levels(
        checkAgentPlugins(fixture({ "plugin.json": { ...ROOT, name: "P!" } }), {
          name: "p",
        }),
      ),
    ).toEqual(["error"]);
  });

  it("warns on a root plugin.json without $schema (legacy Copilot manifest)", () => {
    const checks = checkAgentPlugins(
      fixture({ "plugin.json": { name: "p" } }),
      { name: "p" },
    );
    expect(levels(checks)).toEqual(["warn"]);
    expect(checks[0]?.message).toMatch(/legacy Copilot manifest/);
  });

  it("warns when a non-portable plugin has an Agent Plugins manifest", () => {
    const dir = fixture({ "plugin.json": ROOT, "commands/c.md": "x" });
    const checks = checkAgentPlugins(dir, { name: "p" });
    expect(levels(checks)).toEqual(["warn"]);
    expect(checks[0]?.message).toMatch(/commands, agents and hooks/);
  });

  it("errors on unparseable JSON", () => {
    expect(
      levels(
        checkAgentPlugins(fixture({ "plugin.json": "{ nope" }), undefined),
      ),
    ).toEqual(["error"]);
  });
});

describe("checkAgentPlugins — mcp.json", () => {
  it("errors on a schema violation", () => {
    const dir = fixture({
      "plugin.json": ROOT,
      "mcp.json": {
        $schema: AP_MCP_SCHEMA,
        mcpServers: { p: { command: "node" } },
      },
    });
    expect(levels(checkAgentPlugins(dir, { name: "p" }))).toContain("error");
  });

  it("errors when its version differs from plugin.json (§10.1)", () => {
    const dir = fixture({
      "plugin.json": ROOT,
      "mcp.json": {
        ...MCP,
        $schema: "https://agent-plugins.org/schemas/1.1.0/mcp.schema.json",
      },
    });
    const messages = checkAgentPlugins(dir, { name: "p" }).map(
      (c) => c.message,
    );
    expect(messages.some((m) => m.includes("differs from plugin.json"))).toBe(
      true,
    );
  });
});

describe("frontmatters", () => {
  it("parses a valid frontmatter and keeps types", () => {
    const fm = parseFrontmatter(
      '---\ndescription: "x: y"\nargument-hint: [target]\ndisable-model-invocation: true\n---\nBody\n',
    );
    expect(fm).toEqual({
      status: "ok",
      data: {
        description: "x: y",
        "argument-hint": ["target"],
        "disable-model-invocation": true,
      },
    });
  });

  it("reports what a strict YAML parser rejects", () => {
    const good = fixture({
      "agents/a.md": "---\nname: a\ndescription: ok\n---\n",
    });
    expect(checkFrontmatters(good)).toEqual([]);
    const bad = fixture({
      "commands/c.md": '---\ndescription: "Fait X: "quoted""\n---\n',
      "agents/a.md": "---\ndescription: Does X: when Y\n---\n",
    });
    expect(levels(checkFrontmatters(bad))).toEqual(["error", "error"]);
  });
});

describe("checkSkills (Agent Skills)", () => {
  it("accepts a skill whose name is its directory", () => {
    const dir = fixture({
      "skills/s/SKILL.md": "---\nname: s\ndescription: Does S.\n---\n",
    });
    expect(checkSkills(dir)).toEqual([]);
  });

  it("warns on a name that differs from the directory", () => {
    const dir = fixture({
      "skills/s/SKILL.md": "---\nname: other\ndescription: Does S.\n---\n",
    });
    expect(levels(checkSkills(dir))).toEqual(["warn"]);
  });

  it("errors on a missing or too long description", () => {
    const missing = fixture({ "skills/s/SKILL.md": "---\nname: s\n---\n" });
    expect(levels(checkSkills(missing))).toEqual(["error"]);
    const long = fixture({
      "skills/s/SKILL.md": `---\nname: s\ndescription: ${"x".repeat(1025)}\n---\n`,
    });
    expect(checkSkills(long)[0]?.message).toMatch(/1025 characters/);
  });
});

describe("hook scripts", () => {
  const hooks = (command: string) => ({
    hooks: {
      PostToolUse: [
        { matcher: "Write", hooks: [{ type: "command", command }] },
      ],
    },
  });

  it("finds scripts run directly, with or without quotes, not via an interpreter", () => {
    const dir = fixture({
      "hooks/hooks.json": {
        hooks: {
          A: [{ hooks: [{ command: '"${CLAUDE_PLUGIN_ROOT}"/scripts/a.sh' }] }],
          B: [
            {
              hooks: [{ command: '"${CLAUDE_PLUGIN_ROOT}/scripts/b.sh" --x' }],
            },
          ],
          C: [{ hooks: [{ command: "${CLAUDE_PLUGIN_ROOT}/scripts/c.sh" }] }],
          D: [
            { hooks: [{ command: "bash ${CLAUDE_PLUGIN_ROOT}/scripts/d.sh" }] },
          ],
        },
      },
    });
    expect(hookScripts(dir).map((s) => s.rel)).toEqual([
      "scripts/a.sh",
      "scripts/b.sh",
      "scripts/c.sh",
    ]);
  });

  it.skipIf(process.platform === "win32")(
    "errors on a script without the executable bit, accepts an executable one",
    () => {
      const dir = fixture({
        "hooks/hooks.json": hooks('"${CLAUDE_PLUGIN_ROOT}"/scripts/h.sh'),
        "scripts/h.sh": "#!/bin/sh\n",
      });
      const script = path.join(dir, "scripts", "h.sh");
      fs.chmodSync(script, 0o644);
      expect(levels(checkHookScripts(dir))).toEqual(["error"]);
      fs.chmodSync(script, 0o755);
      expect(checkHookScripts(dir)).toEqual([]);
    },
  );

  it.skipIf(!isGitAvailable())(
    "errors on a script tracked as 100644 in the git index",
    () => {
      const dir = fixture({
        "hooks/hooks.json": hooks("${CLAUDE_PLUGIN_ROOT}/scripts/h.sh"),
        "scripts/h.sh": "#!/bin/sh\n",
      });
      fs.chmodSync(path.join(dir, "scripts", "h.sh"), 0o755);
      execFileSync("git", ["init", "-q"], { cwd: dir });
      execFileSync("git", ["add", "-A"], { cwd: dir });
      execFileSync("git", ["update-index", "--chmod=-x", "scripts/h.sh"], {
        cwd: dir,
      });
      const checks = checkHookScripts(dir);
      expect(levels(checks)).toEqual(["error"]);
      expect(checks[0]?.message).toMatch(/in the git index/);
    },
  );

  it("ignores scripts run through an interpreter", () => {
    const dir = fixture({
      "hooks/hooks.json": hooks("bash ${CLAUDE_PLUGIN_ROOT}/scripts/x.sh"),
      "scripts/x.sh": "#!/bin/sh\n",
    });
    expect(checkHookScripts(dir)).toEqual([]);
  });
});
