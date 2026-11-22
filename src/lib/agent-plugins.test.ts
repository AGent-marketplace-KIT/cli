import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { afterAll, describe, expect, it } from "vitest";
import {
  AP_MCP_SCHEMA,
  AP_PLUGIN_SCHEMA,
  agentPluginsVersion,
  buildRootManifest,
  checkMcpSemantics,
  extensionProblems,
  isPortable,
  nonPortableReasons,
  schemasDir,
  toAgentPluginsMcp,
  validateMcpData,
  validateRootManifestData,
} from "./agent-plugins.js";

// Independent validators compiled from the embedded official schemas.
const ajv = new Ajv2020({ strict: false, allErrors: true });
const load = (f: string) =>
  JSON.parse(fs.readFileSync(path.join(schemasDir(), f), "utf8"));
const officialPlugin = ajv.compile(load("plugin.schema.json"));
const officialMcp = ajv.compile(load("mcp.schema.json"));

const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});
function pluginDir(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-ap-"));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  return dir;
}

describe("embedded schemas", () => {
  it("are the 1.0.0 schemas with their canonical ids", () => {
    expect(load("plugin.schema.json").$id).toBe(AP_PLUGIN_SCHEMA);
    expect(load("mcp.schema.json").$id).toBe(AP_MCP_SCHEMA);
    expect(agentPluginsVersion(AP_PLUGIN_SCHEMA)).toBe("1.0.0");
  });
});

describe("toAgentPluginsMcp (R14, ported from the prototype)", () => {
  it("converts the template server, with a relative ./ argument for Cursor", () => {
    const r = toAgentPluginsMcp({
      mcpServers: {
        s: { command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/servers/s.mjs"] },
      },
    });
    expect(r.status).toBe("fixed");
    if (r.status !== "fixed") return;
    expect(r.json).toEqual({
      $schema: AP_MCP_SCHEMA,
      mcpServers: {
        s: { type: "stdio", command: "node", args: ["./servers/s.mjs"] },
      },
    });
    expect(officialMcp(r.json), JSON.stringify(officialMcp.errors)).toBe(true);
  });

  it("keeps ${PLUGIN_ROOT} in args when an explicit cwd is set", () => {
    const r = toAgentPluginsMcp({
      mcpServers: {
        s: {
          command: "node",
          cwd: "${CLAUDE_PLUGIN_ROOT}/data",
          args: ["${CLAUDE_PLUGIN_ROOT}/servers/s.mjs"],
        },
      },
    });
    expect(r.status).toBe("fixed");
    if (r.status !== "fixed") return;
    const s = (r.json.mcpServers as Record<string, Record<string, unknown>>).s;
    expect(s?.args).toEqual(["${PLUGIN_ROOT}/servers/s.mjs"]);
    expect(s?.cwd).toBe("${PLUGIN_ROOT}/data");
    expect(officialMcp(r.json)).toBe(true);
  });

  it("turns a bundled command into a ./ path and maps CLAUDE_PLUGIN_DATA", () => {
    const r = toAgentPluginsMcp({
      mcpServers: {
        s: {
          command: "${CLAUDE_PLUGIN_ROOT}/bin/srv",
          env: { D: "${CLAUDE_PLUGIN_DATA}/x" },
        },
      },
    });
    expect(r.status).toBe("fixed");
    if (r.status !== "fixed") return;
    const s = (r.json.mcpServers as Record<string, Record<string, unknown>>).s;
    expect(s?.command).toBe("./bin/srv");
    expect(s?.env).toEqual({ D: "${PLUGIN_DATA}/x" });
    expect(officialMcp(r.json)).toBe(true);
  });

  it("maps an https http server to streamable-http and keeps sse", () => {
    const r = toAgentPluginsMcp({
      mcpServers: {
        r: { type: "http", url: "https://x.example.com/mcp" },
        e: { type: "sse", url: "https://x.example.com/sse" },
        l: { url: "http://localhost:3000/mcp" },
      },
    });
    expect(r.status).toBe("fixed");
    if (r.status !== "fixed") return;
    const servers = r.json.mcpServers as Record<string, { type: string }>;
    expect(servers.r?.type).toBe("streamable-http");
    expect(servers.e?.type).toBe("sse");
    expect(servers.l?.type).toBe("streamable-http");
    expect(officialMcp(r.json)).toBe(true);
  });

  it.each([
    [
      "a user environment variable",
      { s: { command: "node", env: { TOKEN: "${API_TOKEN}" } } },
    ],
    ["a shell command string", { s: { command: "npx -y foo" } }],
    ["a plain http remote", { r: { url: "http://x.example.com/mcp" } }],
    [
      "a reserved env name",
      { s: { command: "node", env: { PLUGIN_ROOT: "/x" } } },
    ],
    ["an unknown key", { s: { command: "node", timeout: 5 } }],
    ["a server with neither command nor url", { s: { args: ["x"] } }],
    ["a relative cwd", { s: { command: "node", cwd: "data" } }],
  ])("refuses %s", (_label, mcpServers) => {
    expect(toAgentPluginsMcp({ mcpServers }).status).toBe("manual");
  });

  it("refuses a file without mcpServers", () => {
    expect(toAgentPluginsMcp({}).status).toBe("manual");
  });
});

describe("buildRootManifest", () => {
  it("keeps only the portable fields, valid against the official schema", () => {
    const root = buildRootManifest({
      name: "my-mcp",
      version: "0.1.0",
      description: "d",
      author: { name: "Acme", email: "a@b.co", team: "x" } as never,
      license: "MIT",
      keywords: ["k"],
      userConfig: { token: {} },
      lspServers: {},
      mcpServers: "./.mcp.json",
    });
    expect(root).toEqual({
      $schema: AP_PLUGIN_SCHEMA,
      name: "my-mcp",
      version: "0.1.0",
      description: "d",
      author: { name: "Acme", email: "a@b.co" },
      license: "MIT",
      keywords: ["k"],
    });
    expect(officialPlugin(root), JSON.stringify(officialPlugin.errors)).toBe(
      true,
    );
  });

  it("keeps the extensions of the existing root manifest", () => {
    const ext = { "com.example.client": { setting: true } };
    expect(buildRootManifest({ name: "x" }, ext).extensions).toEqual(ext);
  });

  it("the official schema rejects a Claude-only key", () => {
    expect(
      officialPlugin({ ...buildRootManifest({ name: "x" }), userConfig: {} }),
    ).toBe(false);
  });
});

describe("isPortable", () => {
  it("accepts a plugin with only skills and MCP servers", () => {
    const dir = pluginDir({ "skills/a/SKILL.md": "x", ".mcp.json": "{}" });
    expect(isPortable(dir, { name: "p" })).toBe(true);
  });

  it.each([
    "commands/c.md",
    "agents/a.md",
    "hooks/hooks.json",
    ".lsp.json",
    "output-styles/s.md",
  ])("refuses a plugin with %s", (rel) => {
    expect(isPortable(pluginDir({ [rel]: "x" }), { name: "p" })).toBe(false);
  });

  it("refuses component fields in the Claude manifest", () => {
    const dir = pluginDir();
    expect(nonPortableReasons(dir, { name: "p", userConfig: {} })).toEqual([
      '"userConfig"',
    ]);
    expect(isPortable(dir, { name: "p", mcpServers: "./x.json" })).toBe(false);
    expect(isPortable(dir, { name: "p", mcpServers: { s: {} } })).toBe(true);
  });
});

describe("validateRootManifestData", () => {
  it("accepts a valid manifest", () => {
    expect(validateRootManifestData(buildRootManifest({ name: "ok" }))).toEqual(
      [],
    );
  });

  it("only warns about an unknown top-level field (§5.2)", () => {
    const problems = validateRootManifestData({
      ...buildRootManifest({ name: "ok" }),
      commands: "./commands",
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]?.level).toBe("warn");
    expect(problems[0]?.message).toContain('"commands"');
  });

  it("rejects other violations", () => {
    const problems = validateRootManifestData({
      $schema: AP_PLUGIN_SCHEMA,
      name: "Bad--Name",
      author: { name: "x", role: "y" },
    });
    expect(problems.filter((p) => p.level === "error").length).toBe(2);
  });

  it("validates mcp.json", () => {
    expect(validateMcpData({ $schema: AP_MCP_SCHEMA, mcpServers: {} })).toEqual(
      [],
    );
    expect(
      validateMcpData({
        $schema: AP_MCP_SCHEMA,
        mcpServers: { s: { command: "node" } },
      }).length,
    ).toBeGreaterThan(0);
  });
});

describe("audit against agent-plugins.org 1.0.0", () => {
  it("never converts an MCP configuration into a file the spec rejects", () => {
    for (const mcpServers of [
      { r: { url: "https://user:pw@x.example.com/mcp" } },
      { r: { url: "https://x.example.com/mcp#frag" } },
      {
        r: {
          url: "https://x.example.com/mcp",
          headers: { Authorization: "Bearer abc" },
        },
      },
      { s: { command: "node", env: { API_KEY: "abc" } } },
      { s: { command: "node", cwd: "${CLAUDE_PLUGIN_ROOT}/../outside" } },
      { s: { command: "${CLAUDE_PLUGIN_ROOT}/../bin/srv" } },
      { s: { command: "bin/srv" } },
      {
        r: {
          url: "https://x.example.com/mcp",
          headers: { "X Tenant": "a" },
        },
      },
      {
        r: {
          url: "https://x.example.com/mcp",
          headers: { "X-Tenant": "a\nX-Injected: 1" },
        },
      },
    ]) {
      expect(
        toAgentPluginsMcp({ mcpServers }).status,
        JSON.stringify(mcpServers),
      ).toBe("manual");
    }
  });

  it("accepts http on any IPv4 loopback address", () => {
    const r = toAgentPluginsMcp({
      mcpServers: { r: { type: "http", url: "http://127.0.0.5:8080/mcp" } },
    });
    expect(r.status).toBe("fixed");
  });

  it("checkMcpSemantics flags sse as optional for clients", () => {
    expect(
      checkMcpSemantics({
        mcpServers: { r: { type: "sse", url: "https://x.example.com/sse" } },
      }),
    ).toEqual([expect.objectContaining({ level: "warn" })]);
  });

  it("a non-object extension namespace is fatal, a non-object extensions field is not", () => {
    const base = buildRootManifest({ name: "x" });
    expect(
      validateRootManifestData({ ...base, extensions: { "com.a.b": 1 } }),
    ).toEqual([expect.objectContaining({ level: "error" })]);
    expect(validateRootManifestData({ ...base, extensions: 1 })).toEqual([
      expect.objectContaining({ level: "warn" }),
    ]);
    expect(
      extensionProblems({ extensions: { client: {}, "com.ok.client": {} } }),
    ).toHaveLength(1);
  });

  it("a custom skills path is not portable (Agent Plugins only reads skills/)", () => {
    const dir = pluginDir();
    expect(
      nonPortableReasons(dir, { name: "p", skills: "./my-skills" }),
    ).toEqual(['"skills" (custom path)']);
    expect(isPortable(dir, { name: "p", skills: "./skills/" })).toBe(true);
  });
});
