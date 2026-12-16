import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { AP_MCP_SCHEMA, AP_PLUGIN_SCHEMA } from "../agent-plugins.js";
import { isGitAvailable } from "../git.js";
import { VirtualFs } from "../vfs.js";
import { loadContext } from "./context.js";
import { r05 } from "./r05-frontmatter.js";
import { r06 } from "./r06-hook-executable.js";
import { r11 } from "./r11-skill-name.js";
import { r13 } from "./r13-root-manifest.js";
import type { Finding, Rule } from "./types.js";

/**
 * Rule-level checks of a plugin's files (frontmatters, hook scripts, Agent
 * Skills, Agent Plugins manifest and mcp.json): one valid and one invalid case
 * per check, on a marketplace with a single plugin "p" under plugins/p.
 */

const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function plugin(files: Record<string, string | object>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-rules-"));
  tmpDirs.push(root);
  const all: Record<string, string | object> = {
    ".claude-plugin/marketplace.json": {
      name: "m",
      owner: { name: "o" },
      plugins: [{ name: "p", source: "./plugins/p" }],
    },
  };
  for (const [rel, content] of Object.entries(files))
    all[`plugins/p/${rel}`] = content;
  for (const [rel, content] of Object.entries(all)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(
      abs,
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return root;
}

function detect(rule: Rule, root: string): Finding[] {
  return rule.detect(
    loadContext(root, new VirtualFs(), { unsafe: false, agmkVersion: "0.0.0" }),
  );
}

const levels = (findings: Finding[]) => findings.map((f) => f.severity);
const messages = (findings: Finding[]) => findings.map((f) => f.message);

const CLAUDE = {
  ".claude-plugin/plugin.json": { name: "p", version: "0.1.0" },
};
const ROOT = { $schema: AP_PLUGIN_SCHEMA, name: "p", version: "0.1.0" };
const stdio = (server: object) => ({
  $schema: AP_MCP_SCHEMA,
  mcpServers: { s: { type: "stdio", command: "node", ...server } },
});

describe("R05 — YAML frontmatters", () => {
  it("accepts a valid frontmatter and reports what strict YAML rejects", () => {
    expect(
      detect(
        r05,
        plugin({ "agents/a.md": "---\nname: a\ndescription: ok\n---\n" }),
      ),
    ).toEqual([]);
    const findings = detect(
      r05,
      plugin({
        "commands/c.md": '---\ndescription: "Fait X: "quoted""\n---\n',
        "agents/a.md": "---\ndescription: Does X: when Y\n---\n",
      }),
    );
    expect(levels(findings)).toEqual(["error", "error"]);
  });
});

describe("R06 — hook scripts", () => {
  const hooks = (command: string) => ({
    hooks: { PostToolUse: [{ hooks: [{ type: "command", command }] }] },
  });

  it.skipIf(process.platform === "win32")(
    "reports a script without the executable bit, accepts an executable one",
    () => {
      const root = plugin({
        "hooks/hooks.json": hooks('"${CLAUDE_PLUGIN_ROOT}"/scripts/h.sh'),
        "scripts/h.sh": "#!/bin/sh\n",
      });
      const script = path.join(root, "plugins", "p", "scripts", "h.sh");
      fs.chmodSync(script, 0o644);
      expect(levels(detect(r06, root))).toEqual(["error"]);
      fs.chmodSync(script, 0o755);
      expect(detect(r06, root)).toEqual([]);
    },
  );

  it.skipIf(!isGitAvailable())(
    "reports a script tracked as 100644 in the git index",
    () => {
      const root = plugin({
        "hooks/hooks.json": hooks("${CLAUDE_PLUGIN_ROOT}/scripts/h.sh"),
        "scripts/h.sh": "#!/bin/sh\n",
      });
      fs.chmodSync(path.join(root, "plugins", "p", "scripts", "h.sh"), 0o755);
      execFileSync("git", ["init", "-q"], { cwd: root });
      execFileSync("git", ["add", "-A"], { cwd: root });
      execFileSync(
        "git",
        ["update-index", "--chmod=-x", "plugins/p/scripts/h.sh"],
        { cwd: root },
      );
      expect(messages(detect(r06, root))[0]).toMatch(/in the git index/);
    },
  );

  it("ignores scripts run through an interpreter", () => {
    const root = plugin({
      "hooks/hooks.json": hooks("bash ${CLAUDE_PLUGIN_ROOT}/scripts/x.sh"),
      "scripts/x.sh": "#!/bin/sh\n",
    });
    expect(detect(r06, root)).toEqual([]);
  });
});

describe("R11 — Agent Skills", () => {
  const skill = (fm: string, dir = "s") => ({
    ...CLAUDE,
    [`skills/${dir}/SKILL.md`]: `---\n${fm}\n---\n\nBody\n`,
  });

  it("accepts a valid skill", () => {
    expect(detect(r11, plugin(skill("name: s\ndescription: Does S.")))).toEqual(
      [],
    );
  });

  it("ignores a SKILL.md that is not a regular file", () => {
    const root = plugin(CLAUDE);
    fs.mkdirSync(path.join(root, "plugins", "p", "skills", "s", "SKILL.md"), {
      recursive: true,
    });
    expect(detect(r11, root)).toEqual([]);
  });

  it("warns on a name that differs from the directory (error in a portable plugin)", () => {
    expect(
      levels(detect(r11, plugin(skill("name: other\ndescription: Does S.")))),
    ).toEqual(["warn"]);
    const portable = detect(
      r11,
      plugin({
        ...skill("name: other\ndescription: Does S."),
        "plugin.json": ROOT,
      }),
    );
    expect(levels(portable)).toEqual(["error"]);
    expect(portable[0]?.fixable).toBe("unsafe");
  });

  it("reports a name outside the Agent Skills charset, without an automatic fix", () => {
    const findings = detect(
      r11,
      plugin(skill("name: My_Skill\ndescription: Does S.", "My_Skill")),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.fixable).toBe("none");
    expect(findings[0]?.message).toMatch(/lowercase letters, digits/);
  });

  it("reports a missing or too long description, and a missing frontmatter", () => {
    expect(levels(detect(r11, plugin(skill("name: s"))))).toEqual(["error"]);
    expect(
      messages(
        detect(r11, plugin(skill(`name: s\ndescription: ${"x".repeat(1025)}`))),
      )[0],
    ).toMatch(/1025 characters/);
    expect(
      levels(detect(r11, plugin({ ...CLAUDE, "skills/s/SKILL.md": "# S\n" }))),
    ).toEqual(["error"]);
  });

  it("in a portable plugin, refuses fields and types outside Agent Skills", () => {
    const findings = detect(
      r11,
      plugin({
        ...skill(
          `name: s\ndescription: Does S.\nargument-hint: x\nmetadata:\n  n: 1\ncompatibility: ${"c".repeat(501)}\nallowed-tools:\n  - Read`,
        ),
        "plugin.json": ROOT,
      }),
    );
    expect(levels(findings)).toEqual(["error", "error", "error", "error"]);
    expect(messages(findings).join("\n")).toMatch(/"argument-hint"/);
  });

  it("leaves Claude Code-only fields alone in a non-portable plugin", () => {
    expect(
      detect(
        r11,
        plugin(skill("name: s\ndescription: Does S.\nargument-hint: x")),
      ),
    ).toEqual([]);
  });
});

describe("R13 — Agent Plugins manifest", () => {
  it("accepts a valid portable plugin", () => {
    expect(
      detect(
        r13,
        plugin({
          ...CLAUDE,
          "plugin.json": ROOT,
          "mcp.json": stdio({ args: ["./s.mjs"] }),
        }),
      ),
    ).toEqual([]);
  });

  it("reports an unsupported Agent Plugins version", () => {
    const findings = detect(
      r13,
      plugin({
        "plugin.json": {
          ...ROOT,
          $schema: "https://agent-plugins.org/schemas/9.9.9/plugin.schema.json",
        },
      }),
    );
    expect(levels(findings)).toEqual(["error"]);
    expect(findings[0]?.message).toMatch(
      /unsupported Agent Plugins version 9\.9\.9/,
    );
  });

  it("without a Claude manifest: warns on an unknown field, errors on other violations", () => {
    expect(
      levels(detect(r13, plugin({ "plugin.json": { ...ROOT, skills: "x" } }))),
    ).toEqual(["warn"]);
    expect(
      levels(detect(r13, plugin({ "plugin.json": { ...ROOT, name: "P!" } }))),
    ).toEqual(["error"]);
  });

  it("re-synchronizes a manifest that drifted from .claude-plugin/plugin.json", () => {
    const findings = detect(
      r13,
      plugin({
        ".claude-plugin/plugin.json": { name: "p", version: "2.0.0" },
        "plugin.json": ROOT,
      }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.fixable).toBe("safe");
  });

  it("treats a non-object extension namespace as fatal and a non-reverse-domain key as a warning", () => {
    const fatal = detect(
      r13,
      plugin({
        "plugin.json": { ...ROOT, extensions: { "com.example.client": 1 } },
      }),
    );
    expect(levels(fatal)).toEqual(["error"]);
    const named = detect(
      r13,
      plugin({ "plugin.json": { ...ROOT, extensions: { client: {} } } }),
    );
    expect(levels(named)).toEqual(["warn"]);
    expect(named[0]?.message).toMatch(/reverse-domain/);
  });

  it("warns on a root plugin.json without $schema, and on a non-portable plugin with one", () => {
    expect(
      messages(
        detect(
          r13,
          plugin({ "plugin.json": { name: "p" }, "commands/c.md": "x" }),
        ),
      )[0],
    ).toMatch(/legacy Copilot manifest/);
    const nonPortable = detect(
      r13,
      plugin({ ...CLAUDE, "plugin.json": ROOT, "commands/c.md": "x" }),
    );
    expect(messages(nonPortable)[0]).toMatch(/commands, agents and hooks/);
  });

  it("reports components of the wrong kind and files outside the plugin root", () => {
    expect(
      messages(
        detect(
          r13,
          plugin({ ...CLAUDE, "plugin.json": ROOT, skills: "not a dir" }),
        ),
      ),
    ).toEqual([expect.stringMatching(/skills must be a directory/)]);
    if (process.platform !== "win32") {
      const root = plugin({ ...CLAUDE, "plugin.json": ROOT });
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-outside-"));
      tmpDirs.push(outside);
      fs.writeFileSync(path.join(outside, "SKILL.md"), "---\nname: x\n---\n");
      fs.mkdirSync(path.join(root, "plugins", "p", "skills"));
      fs.symlinkSync(outside, path.join(root, "plugins", "p", "skills", "x"));
      expect(messages(detect(r13, root)).join("\n")).toMatch(
        /outside the plugin root/,
      );
    }
  });

  it("checks mcp.json beyond its schema", () => {
    const cases: [object, "error" | "warn", RegExp][] = [
      [
        stdio({ command: "bin/server" }),
        "error",
        /bare executable name or a plugin-relative path/,
      ],
      [stdio({ command: "./../server" }), "error", /leaves the plugin root/],
      [stdio({ cwd: "${PLUGIN_DATA}/../x" }), "error", /leaves its root/],
      [stdio({ env: { API_TOKEN: "abc" } }), "warn", /credential/],
      [
        {
          $schema: AP_MCP_SCHEMA,
          mcpServers: {
            r: {
              type: "streamable-http",
              url: "https://u:p@x.example.com/mcp",
            },
          },
        },
        "error",
        /user information/,
      ],
      [
        {
          $schema: AP_MCP_SCHEMA,
          mcpServers: {
            r: { type: "streamable-http", url: "http://x.example.com/mcp" },
          },
        },
        "error",
        /https/,
      ],
      [
        {
          $schema: AP_MCP_SCHEMA,
          mcpServers: {
            r: {
              type: "streamable-http",
              url: "https://x.example.com/mcp",
              headers: { Authorization: "Bearer x" },
            },
          },
        },
        "error",
        /credential/,
      ],
      [
        {
          $schema: AP_MCP_SCHEMA,
          mcpServers: {
            r: {
              type: "streamable-http",
              url: "https://x.example.com/mcp",
              headers: { "X-A": "1", "x-a": "2" },
            },
          },
        },
        "error",
        /twice/,
      ],
      [
        {
          $schema: AP_MCP_SCHEMA,
          mcpServers: {
            r: {
              type: "streamable-http",
              url: "https://x.example.com/mcp",
              headers: { "X Tenant": "a" },
            },
          },
        },
        "error",
        /not a valid HTTP field name/,
      ],
      [
        {
          $schema: AP_MCP_SCHEMA,
          mcpServers: {
            r: {
              type: "streamable-http",
              url: "https://x.example.com/mcp",
              headers: { "X-Tenant": "a\r\nX-Injected: 1" },
            },
          },
        },
        "error",
        /characters HTTP does not allow/,
      ],
      [
        {
          $schema: AP_MCP_SCHEMA,
          mcpServers: { r: { type: "sse", url: "https://x.example.com/sse" } },
        },
        "warn",
        /sse transport is optional/,
      ],
    ];
    for (const [mcp, level, pattern] of cases) {
      const findings = detect(
        r13,
        plugin({ ...CLAUDE, "plugin.json": ROOT, "mcp.json": mcp }),
      );
      expect(levels(findings), JSON.stringify(mcp)).toEqual([level]);
      expect(findings[0]?.message, JSON.stringify(mcp)).toMatch(pattern);
    }
    const loopback = detect(
      r13,
      plugin({
        ...CLAUDE,
        "plugin.json": ROOT,
        "mcp.json": {
          $schema: AP_MCP_SCHEMA,
          mcpServers: {
            r: { type: "streamable-http", url: "http://127.0.0.5:3000/mcp" },
          },
        },
      }),
    );
    expect(loopback).toEqual([]);
  });

  it("realigns an mcp.json of another version only when its content is valid 1.0.0", () => {
    const draft = "https://agent-plugins.org/schemas/1.1.0/mcp.schema.json";
    const valid = detect(
      r13,
      plugin({
        ...CLAUDE,
        "plugin.json": ROOT,
        "mcp.json": { ...stdio({}), $schema: draft },
      }),
    );
    expect(valid).toHaveLength(1);
    expect(valid[0]?.fixable).toBe("safe");
    expect(valid[0]?.message).toMatch(/targets Agent Plugins 1\.1\.0.*aligned/);
    // `extensions` on a server is not in 1.0.0: changing $schema would break it.
    const later = detect(
      r13,
      plugin({
        ...CLAUDE,
        "plugin.json": ROOT,
        "mcp.json": {
          $schema: draft,
          mcpServers: {
            s: {
              type: "stdio",
              command: "node",
              extensions: { "com.example.client": {} },
            },
          },
        },
      }),
    );
    expect(later).toHaveLength(1);
    expect(later[0]?.fixable).toBe("none");
    expect(later[0]?.message).toMatch(/not valid Agent Plugins 1\.0\.0/);
  });

  it("reports a stdio command or cwd that resolves outside the plugin root", () => {
    if (process.platform === "win32") return;
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-outside-"));
    tmpDirs.push(outside);
    fs.writeFileSync(path.join(outside, "server"), "#!/bin/sh\n");
    const root = plugin({
      ...CLAUDE,
      "plugin.json": ROOT,
      "mcp.json": stdio({ command: "./bin", cwd: "${PLUGIN_ROOT}/data" }),
    });
    fs.symlinkSync(outside, path.join(root, "plugins", "p", "bin"));
    fs.symlinkSync(outside, path.join(root, "plugins", "p", "data"));
    expect(messages(detect(r13, root))).toEqual([
      expect.stringMatching(
        /command "\.\/bin" resolves outside the plugin root/,
      ),
      expect.stringMatching(/cwd "\$\{PLUGIN_ROOT\}\/data" resolves outside/),
    ]);
  });

  it("generates mcp.json for a portable plugin whose servers are only in .mcp.json", () => {
    const findings = detect(
      r13,
      plugin({
        ...CLAUDE,
        "plugin.json": ROOT,
        ".mcp.json": {
          mcpServers: {
            s: { command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/s.mjs"] },
          },
        },
      }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.fixable).toBe("safe");
    const refused = detect(
      r13,
      plugin({
        ...CLAUDE,
        "plugin.json": ROOT,
        ".mcp.json": {
          mcpServers: { s: { command: "node", env: { K: "${API_KEY}" } } },
        },
      }),
    );
    expect(refused[0]?.fixable).toBe("none");
  });

  it("reports an mcp.json out of step with .mcp.json", () => {
    const findings = detect(
      r13,
      plugin({
        ...CLAUDE,
        "plugin.json": ROOT,
        ".mcp.json": {
          mcpServers: {
            s: { command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/v2.mjs"] },
          },
        },
        "mcp.json": stdio({ args: ["./v1.mjs"] }),
      }),
    );
    expect(messages(findings)).toEqual([
      expect.stringMatching(/not in step with \.mcp\.json/),
    ]);
  });
});
