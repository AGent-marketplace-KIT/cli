#!/usr/bin/env node
/**
 * End-to-end check of what agmk generates, with the real clients (run in CI):
 *
 * 1. agmk creates a marketplace that targets every installable agent, with
 *    one plugin per built-in template and "trap" values (quotes, backslashes),
 *    builds its registries, and must pass `validate`, `repair --check` and
 *    have nothing to repair.
 * 2. The marketplace is added and every plugin installed with the Claude Code,
 *    GitHub Copilot and OpenAI Codex CLIs, each in an isolated home.
 * 3. For the clients without a headless install command (Cursor, VS Code,
 *    Kiro, Antigravity), what they consume is validated instead: the Cursor
 *    registry and mirrors, and the portable plugins against the Agent Plugins
 *    schemas published on agent-plugins.org and the Agent Skills reference
 *    validator (skills-ref).
 *
 * Usage: node scripts/agent-install-check.mjs [--require a,b,…]
 *   --require   checks that must run (claude, copilot, codex, skills-ref,
 *               schemas); others are skipped when their tool is missing.
 * Environment: AGMK_CLI (default dist/index.js), CLAUDE_BIN, COPILOT_BIN,
 *   CODEX_BIN, SKILLS_REF_BIN (default: claude, copilot, codex, agentskills).
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020Module from "ajv/dist/2020.js";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const agmk = process.env.AGMK_CLI ?? path.join(repo, "dist", "index.js");
const args = process.argv.slice(2);
const requireIndex = args.indexOf("--require");
const required = new Set(
  requireIndex === -1 ? [] : (args[requireIndex + 1] ?? "").split(","),
);

const MARKETPLACE = "agmk-ci";
const OWNER = 'Équipe "Core" \\ R&D';
const DESCRIPTION = 'Fait X: "quoted" et \\ backslash #tag';
const TEMPLATES = ["skill", "command", "agent", "hook", "mcp"];
const PORTABLE = ["skill", "mcp"];
const AGENTS = "claude-code,copilot,codex,cursor,vscode,kiro,antigravity";
const plugins = TEMPLATES.map((t) => `ci-${t}`);

const work = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-install-check-"));
const root = path.join(work, MARKETPLACE);
const results = [];

/** Run a command; returns { status, out } (stdout + stderr). */
function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, {
    cwd: opts.cwd ?? root,
    env: { ...process.env, ...opts.env },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 180_000,
  });
  return {
    status: r.error ? -1 : r.status,
    out: `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? String(r.error) : ""}`,
  };
}

function available(bin) {
  return run(bin, ["--version"], { cwd: work }).status === 0;
}

function check(group, name, fn) {
  try {
    const detail = fn();
    results.push({ group, name, ok: true, detail: detail ?? "" });
  } catch (err) {
    results.push({ group, name, ok: false, detail: err.message });
  }
}

function skip(group, reason) {
  if (required.has(group)) {
    results.push({ group, name: "available", ok: false, detail: reason });
  } else {
    results.push({
      group,
      name: "skipped",
      ok: true,
      skipped: true,
      detail: reason,
    });
  }
}

function expectOk(r, what) {
  if (r.status !== 0) {
    throw new Error(
      `${what} exited with ${r.status}:\n${r.out.trim().slice(-1500)}`,
    );
  }
  return r.out;
}

const readJson = (...parts) =>
  JSON.parse(fs.readFileSync(path.join(root, ...parts), "utf8"));

// ---------------------------------------------------------------------------
// 1. Create the marketplace with agmk
// ---------------------------------------------------------------------------
const node = process.execPath;
check("agmk", "init + add (5 templates) + build", () => {
  expectOk(
    run(
      node,
      [
        agmk,
        "init",
        root,
        "-y",
        "-n",
        MARKETPLACE,
        "-o",
        OWNER,
        "-e",
        "ci@example.com",
        "-d",
        DESCRIPTION,
        "--agents",
        AGENTS,
      ],
      { cwd: work },
    ),
    "agmk init",
  );
  for (const template of TEMPLATES) {
    expectOk(
      run(node, [agmk, "add", template, `ci-${template}`, "-d", DESCRIPTION]),
      `agmk add ${template}`,
    );
  }
  expectOk(run(node, [agmk, "build"]), "agmk build");
  return `${plugins.length} plugins`;
});
check("agmk", "validate", () => {
  expectOk(run(node, [agmk, "validate"]), "agmk validate");
});
check("agmk", "repair --check", () => {
  expectOk(run(node, [agmk, "repair", "--check"]), "agmk repair --check");
});
check("agmk", "nothing to repair", () => {
  expectOk(run(node, [agmk, "repair", "--spec", "1.0.0"]), "agmk repair");
});
const git = (gitArgs) =>
  execFileSync(
    "git",
    ["-c", "user.email=ci@example.com", "-c", "user.name=ci", ...gitArgs],
    {
      cwd: root,
      stdio: "ignore",
    },
  );
check("agmk", "git commit", () => {
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "feat: marketplace"]);
});

// ---------------------------------------------------------------------------
// 2. Install with the real clients
// ---------------------------------------------------------------------------
const homes = path.join(work, "homes");

function installWith(group, bin, env, steps) {
  if (!available(bin)) return skip(group, `${bin} not found`);
  check(group, "version", () => {
    const out = run(bin, ["--version"], { env }).out;
    return out.match(/\d+\.\d+\.\d+/)?.[0] ?? out.trim();
  });
  check(group, "marketplace add", () =>
    expectOk(run(bin, steps.add, { env }), `${group} marketplace add`),
  );
  for (const plugin of plugins) {
    check(group, `install ${plugin}`, () =>
      expectOk(
        run(bin, steps.install(`${plugin}@${MARKETPLACE}`), { env }),
        `${group} install ${plugin}`,
      ),
    );
  }
  check(group, "list shows every plugin", () => {
    const out = expectOk(run(bin, steps.list, { env }), `${group} list`);
    const missing = plugins.filter(
      (p) => !steps.listed(out, `${p}@${MARKETPLACE}`),
    );
    if (missing.length > 0)
      throw new Error(`not installed: ${missing.join(", ")}\n${out}`);
    return `${plugins.length}/${plugins.length}`;
  });
}

const claudeHome = path.join(homes, "claude");
installWith(
  "claude",
  process.env.CLAUDE_BIN ?? "claude",
  {
    CLAUDE_CONFIG_DIR: claudeHome,
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  },
  {
    add: ["plugin", "marketplace", "add", root],
    install: (id) => ["plugin", "install", id],
    list: ["plugin", "list"],
    listed: (out, id) => out.includes(id),
  },
);
if (available(process.env.CLAUDE_BIN ?? "claude")) {
  check("claude", "plugin validate --strict (marketplace + plugins)", () => {
    for (const target of [
      root,
      ...plugins.map((p) => path.join(root, "plugins", p)),
    ]) {
      expectOk(
        run(
          process.env.CLAUDE_BIN ?? "claude",
          ["plugin", "validate", target, "--strict"],
          {
            env: { CLAUDE_CONFIG_DIR: claudeHome },
          },
        ),
        `claude plugin validate ${path.relative(root, target) || "."}`,
      );
    }
  });
}

const copilotHome = path.join(homes, "copilot");
fs.mkdirSync(copilotHome, { recursive: true });
installWith(
  "copilot",
  process.env.COPILOT_BIN ?? "copilot",
  { HOME: copilotHome, XDG_CONFIG_HOME: path.join(copilotHome, ".config") },
  {
    add: ["plugin", "marketplace", "add", root],
    install: (id) => ["plugin", "install", id],
    list: ["plugin", "list"],
    listed: (out, id) => out.includes(id),
  },
);

const codexHome = path.join(homes, "codex");
// Codex refuses a CODEX_HOME that does not exist yet.
fs.mkdirSync(path.join(codexHome, ".codex"), { recursive: true });
installWith(
  "codex",
  process.env.CODEX_BIN ?? "codex",
  { HOME: codexHome, CODEX_HOME: path.join(codexHome, ".codex") },
  {
    add: ["plugin", "marketplace", "add", root],
    install: (id) => ["plugin", "add", id],
    list: ["plugin", "list"],
    listed: (out, id) =>
      out
        .split("\n")
        .some((line) => line.startsWith(id) && /installed, enabled/.test(line)),
  },
);

// ---------------------------------------------------------------------------
// 3. Clients without a headless install: validate what they consume
// ---------------------------------------------------------------------------
check("cursor", "registry lists every local plugin", () => {
  const registry = readJson(".cursor-plugin", "marketplace.json");
  const listed = registry.plugins.map((p) => `${p.name}=${p.source}`);
  const expected = plugins.map((p) => `${p}=./plugins/${p}`);
  if (JSON.stringify(listed) !== JSON.stringify(expected)) {
    throw new Error(
      `expected ${expected.join(", ")}, got ${listed.join(", ")}`,
    );
  }
});
check("cursor", "plugin mirrors", () => {
  for (const p of plugins) {
    const mirror = readJson("plugins", p, ".cursor-plugin", "plugin.json");
    if (mirror.name !== p) throw new Error(`${p}: name ${mirror.name}`);
    if (mirror.userConfig || mirror.lspServers)
      throw new Error(`${p}: Claude-only fields`);
  }
});
check("codex", "registry lists every catalog entry", () => {
  const registry = readJson(".agents", "plugins", "marketplace.json");
  const names = registry.plugins.map((p) => p.name);
  if (JSON.stringify(names) !== JSON.stringify(plugins)) {
    throw new Error(`got ${names.join(", ")}`);
  }
});

const Ajv2020 = Ajv2020Module.default ?? Ajv2020Module;
async function publishedSchema(file) {
  const res = await fetch(`https://agent-plugins.org/schemas/1.0.0/${file}`);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json();
}
let schemas;
try {
  schemas = {
    plugin: await publishedSchema("plugin.schema.json"),
    mcp: await publishedSchema("mcp.schema.json"),
  };
} catch (err) {
  skip("schemas", `published schemas unavailable: ${err.message}`);
}
if (schemas) {
  check("schemas", "embedded copies match agent-plugins.org", () => {
    for (const file of ["plugin", "mcp"]) {
      const embedded = JSON.parse(
        fs.readFileSync(
          path.join(
            repo,
            "schemas",
            "agent-plugins",
            "1.0.0",
            `${file}.schema.json`,
          ),
          "utf8",
        ),
      );
      if (JSON.stringify(embedded) !== JSON.stringify(schemas[file])) {
        throw new Error(
          `${file}.schema.json differs from the published schema`,
        );
      }
    }
  });
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const validatePlugin = ajv.compile(schemas.plugin);
  const validateMcp = ajv.compile(schemas.mcp);
  check(
    "agent-plugins",
    "portable plugins (skill, mcp) valid per the published schemas",
    () => {
      for (const template of PORTABLE) {
        const p = `ci-${template}`;
        if (!validatePlugin(readJson("plugins", p, "plugin.json"))) {
          throw new Error(
            `${p}/plugin.json: ${ajv.errorsText(validatePlugin.errors)}`,
          );
        }
      }
      if (!validateMcp(readJson("plugins", "ci-mcp", "mcp.json"))) {
        throw new Error(
          `ci-mcp/mcp.json: ${ajv.errorsText(validateMcp.errors)}`,
        );
      }
    },
  );
}
check("agent-plugins", "no root plugin.json for command, agent, hook", () => {
  for (const template of TEMPLATES.filter((t) => !PORTABLE.includes(t))) {
    if (
      fs.existsSync(path.join(root, "plugins", `ci-${template}`, "plugin.json"))
    ) {
      throw new Error(`ci-${template} has a root plugin.json`);
    }
  }
});
const skillsRef = process.env.SKILLS_REF_BIN ?? "agentskills";
if (run(skillsRef, ["--help"], { cwd: work }).status === 0) {
  check("skills-ref", "Agent Skills reference validator", () => {
    const dir = path.join(root, "plugins", "ci-skill", "skills", "ci-skill");
    return expectOk(
      run(skillsRef, ["validate", dir]),
      "agentskills validate",
    ).trim();
  });
} else {
  skip("skills-ref", `${skillsRef} not found (pip install skills-ref)`);
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
for (const r of results) {
  const mark = r.skipped ? "○" : r.ok ? "✔" : "✗";
  const detail = r.detail ? ` — ${String(r.detail).split("\n")[0]}` : "";
  console.log(`${mark} ${r.group.padEnd(14)} ${r.name}${detail}`);
}
for (const r of failed)
  console.error(`\n✗ ${r.group} / ${r.name}\n${r.detail}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = results.map(
    (r) =>
      `| ${r.group} | ${r.name} | ${r.skipped ? "○ skipped" : r.ok ? "✔" : "✗"} | ${String(r.detail).split("\n")[0].replace(/\|/g, "\\|")} |`,
  );
  fs.appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      "### Marketplace install check",
      "",
      "| Client | Check | Result | Detail |",
      "| --- | --- | --- | --- |",
      ...rows,
      "",
    ].join("\n"),
  );
}
fs.rmSync(work, { recursive: true, force: true });
console.log(
  failed.length === 0
    ? `\nAll ${results.length} checks passed.`
    : `\n${failed.length} of ${results.length} checks failed.`,
);
process.exitCode = failed.length === 0 ? 0 : 1;
