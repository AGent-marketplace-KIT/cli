---
description: What agmk generates for Agent Plugins 1.0.0, for which templates, and why not for every plugin.
---

# Portable plugins (Agent Plugins 1.0.0)

[Agent Plugins](https://github.com/agentplugins/agent-plugins-spec) is a
vendor-neutral plugin format: a `plugin.json` at the plugin root, skills under
`skills/`, MCP servers in `mcp.json`. GitHub Copilot, Cursor, OpenAI Codex,
VS Code, Kiro and Antigravity read it. Claude Code does not: it only reads
`.claude-plugin/plugin.json` and `.mcp.json`. A **portable** plugin therefore
carries both sets of files.

agmk implements the published [Agent Plugins 1.0.0](https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.0.0.md)
specification only. It writes the 1.0.0 `$schema` identifiers, validates
against the 1.0.0 schemas, and reports any other version. Nothing from the
1.1.0 working draft is generated or accepted: no root `hooks.json`, no plugin
icon, no `extensions` on MCP servers.

## What agmk generates

```
plugins/my-mcp/
├── .claude-plugin/plugin.json   # Claude Code manifest — the source of truth
├── plugin.json                  # Agent Plugins 1.0.0 manifest (mirror)
├── .mcp.json                    # Claude Code MCP configuration (${CLAUDE_PLUGIN_ROOT})
├── mcp.json                     # Agent Plugins MCP configuration
└── servers/my-mcp.mjs
```

* `agmk add skill <name>` writes `plugin.json`; `agmk add mcp <name>` writes
  `plugin.json` and `mcp.json`. So does `agmk init --plugin skill|mcp`.
  `--no-portable` skips them.
* The root `plugin.json` keeps only what the closed Agent Plugins schema allows:
  `$schema`, `name`, `version`, `description`, `author` (`name`, `email`, `url`),
  `homepage`, `repository`, `license`, `keywords` — plus `extensions`, kept from
  the existing file.
* **`.claude-plugin/plugin.json` stays the source of truth.** `agmk sync` and
  `agmk bump` refresh an existing root manifest from it; neither ever creates
  one.
* Templates may ship only an Agent Plugins `plugin.json`: `agmk add` then
  generates `.claude-plugin/plugin.json` from it, and `sync` picks such plugins
  up.

## Why only skills and MCP servers

Agent Plugins 1.0.0 defines two component types: skills and MCP servers. Copilot
gives a root Agent Plugins `plugin.json` priority over
`.claude-plugin/plugin.json`, and then loads only `skills/` and `mcp.json` (plus
its own `com.github.copilot/` directory). Adding a root manifest to a plugin
with commands, agents or hooks would make them **disappear in Copilot**.

agmk therefore treats as portable only the plugins without `commands/`,
`agents/`, `hooks/`, `.lsp.json`, `output-styles/`, and without the component
fields `commands`, `agents`, `hooks`, `mcpServers` as a path, `lspServers`,
`outputStyles`, `userConfig` or `channels` in `.claude-plugin/plugin.json`. The
`command`, `agent` and `hook` templates are not portable and get no root
manifest. `agmk validate` warns when a non-portable plugin has one.

## MCP servers and Cursor

In `mcp.json`, the bundled server is launched with a **relative** argument:

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  "mcpServers": {
    "my-mcp": { "type": "stdio", "command": "node", "args": ["./servers/my-mcp.mjs"] }
  }
}
```

The spec makes the plugin root the default working directory of a stdio server
(§7.2.1), and Cursor does not expand `${PLUGIN_ROOT}`: a relative path works in
both. When a server sets an explicit `cwd`, `${PLUGIN_ROOT}` is kept instead.

{% hint style="warning" %}
Not verified in Cursor yet: that it resolves `./servers/…` against the plugin
root. If it does not, keep the Claude configuration (`.mcp.json`) for Cursor —
agmk's Cursor mirror points at it when the plugin has no `mcp.json`.
{% endhint %}

## Validation, offline

`agmk validate` checks the root `plugin.json` and `mcp.json` against the
Agent Plugins **1.0.0** schemas embedded in the package (the spec forbids
fetching a schema at load time; the CI checks the copies still match the ones
published on agent-plugins.org):

* an unsupported version (`$schema` of another release) is an error;
* an unknown top-level field is a warning, any other schema violation an error
  — including a non-object value under an extension namespace; namespaces
  should be reverse-domain (`com.example.client`);
* `mcp.json` must target the same version as `plugin.json` (`agmk repair`
  realigns it on 1.0.0 only when its content is valid 1.0.0), and follow the
  rules the schema cannot express: one-token `command`, bare or `./`; paths
  that stay in their root; absolute URLs without user information or
  fragment, https unless the host is a loopback; valid HTTP header fields
  with unique names; no credentials in `headers` or `env`, which are visible
  package data;
* the legacy `sse` transport is reported: it is optional, and Codex and
  Antigravity do not support it;
* `skills` must be a directory, `mcp.json` a file, and no packaged file — nor
  a stdio server's `./` `command` or `cwd` — may resolve outside the plugin
  root;
* skills must follow [Agent Skills](https://agentskills.io/specification):
  name format, `description` ≤ 1 024 characters, and only the Agent Skills
  frontmatter fields (`name`, `description`, `license`, `allowed-tools`,
  `metadata`, `compatibility`) — a client skips a skill that does not conform,
  so Claude Code-only fields such as `argument-hint` belong in non-portable
  plugins;
* a root `plugin.json` without `$schema` is a warning: Copilot and VS Code read
  it as a legacy Copilot manifest.

## Keeping `.mcp.json` and `mcp.json` in step

Claude Code reads `.mcp.json`; every other client reads `mcp.json`. When a
portable plugin has only `.mcp.json`, `agmk repair --apply` generates
`mcp.json` from it (if the conversion needs no guess). When both exist and
`mcp.json` no longer matches what `.mcp.json` converts to, `agmk validate`
reports it: update both by hand.

## Clients

Per [agent-plugins.org](https://agent-plugins.org/compatible-clients), Agent
Plugins are loaded by VS Code, Cursor, GitHub Copilot, ChatGPT & Codex, Kiro,
Google Antigravity and others (Hermes Agent, OpenClaw, OpenHands…). agmk's CI
installs a generated marketplace with Claude Code, Copilot CLI and Codex CLI,
and validates the portable plugins with the published schemas and the Agent
Skills reference validator.

## Existing plugins

`agmk repair --spec 1.0.0` adds `plugin.json` (and `mcp.json`, converted from
`.mcp.json`) to every portable plugin that has none (rule R14). The conversion
refuses what has no portable equivalent — user environment variables such as
`${API_KEY}`, shell command strings, plain-http remote servers — and then
generates nothing for that plugin. See [`agmk repair`](../commands/repair.md).
