---
description: The agents agmk can serve, their tiers, and how consumers install.
---

# Target agents

`agmk init --agents <list>` records which agents a marketplace serves in
`agmk.json` (`targets`). Agents are grouped into **tiers** by what the
marketplace needs to serve them.

## Tiers

| Tier | Meaning | Agents |
| :--- | :--- | :--- |
| **1 · Native** | Reads `.claude-plugin/marketplace.json` as is. Nothing to generate. | Claude Code, GitHub Copilot CLI, OpenAI Codex CLI |
| **2 · Generated registry** | Needs a committed registry derived from the catalog, written by [`agmk build`](../commands/build.md). | Cursor |
| **3 · Portable plugins** | No registry: the client installs plugins that follow the [Agent Plugins](https://github.com/agentplugins/agent-plugins-spec) standard (root `plugin.json`, `skills/`, `mcp.json`). | VS Code, Kiro, Antigravity CLI |
| **4 · Intent only** | Recorded and documented; agmk generates nothing for them yet. | OpenCode, Windsurf |

`init` fully wires **tier 1**. For **tier 2**, run `agmk build` once; afterwards
`add` / `bump` / `sync` refresh the registry automatically. **Tier 3** clients
install the portable plugins directly: plugins that contain commands, agents or
hooks are not portable (Copilot and Agent Plugins clients only load `skills/`
and `mcp.json` from a plugin that has a root `plugin.json`).

Per [agent-plugins.org](https://agent-plugins.org/compatible-clients), Cursor,
GitHub Copilot and Codex also load Agent Plugins, so the portable plugins agmk
generates work there too, next to their own marketplace format.

Codex is native but benefits from a build: it ignores the catalog's `github`
sources. `agmk build --target codex` writes `.agents/plugins/marketplace.json`,
which converts them to sources Codex supports; when that file exists, Codex
reads it instead of the Claude catalog.

## Agent ids

Use these ids with `--agents` and in `agmk.json`:

`claude-code`, `copilot`, `codex`, `cursor`, `vscode`, `kiro`, `antigravity`,
`opencode`, `windsurf`.

Default for `init`: `claude-code,copilot`. Buildable by `build`: `codex`,
`cursor`.

`gemini` is a deprecated alias of `antigravity`: Gemini CLI no longer responds
for personal accounts since 2026-06-18. It is read as `antigravity`, with a
warning.

## How consumers install

| Agent | Tier | Consumers install with |
| :--- | :--- | :--- |
| **Claude Code** | 1 | `/plugin marketplace add <owner/repo or URL>` → `/plugin install <plugin>@<marketplace>` |
| **GitHub Copilot CLI** | 1 | `copilot plugin marketplace add …` → `copilot plugin install <plugin>@<marketplace>` |
| **OpenAI Codex CLI** | 1 | `codex plugin marketplace add <owner/repo, URL or path>` → `/plugins` in a session, or `codex plugin add <plugin>@<marketplace>` |
| **Cursor** | 2 | add the repository as a Team Marketplace (Teams/Enterprise plan), or clone it into `~/.cursor/plugins/local` |
| **VS Code, Kiro, Antigravity CLI** | 3 | install a portable plugin (`plugins/<name>/` with a root `plugin.json`) from the client |
| **OpenCode, Windsurf** | 4 | no install path yet |

On GitHub the `owner/repo` shorthand works; on any other forge the full git URL
works everywhere.

## What `build` generates

**Codex** — `.agents/plugins/marketplace.json`, with **every catalog entry** in
catalog order: local paths become `{ source: "local", path }`, `github` sources
become `{ source: "url", url: "https://github.com/<repo>.git" }`, `url`,
`git-subdir` and `npm` sources are kept. Each entry gets a `policy` and a
`category` (the entry's, or `Productivity`). Local plugins also get a
`.codex-plugin/plugin.json` mirror, unless they have an Agent Plugins root
`plugin.json` (Codex prefers it).

**Cursor** — `.cursor-plugin/marketplace.json` with the **local** plugins (path
sources); remote entries are left out with a warning naming them, on every
build. Each local plugin gets a `.cursor-plugin/plugin.json` mirror.

The mirrors keep only the manifest fields each client knows, and point at the
plugin's components (`"mcpServers": "./.mcp.json"`, `"skills": "./skills/"`).
Commit these generated files so consumers can install. Details:
[`agmk build`](../commands/build.md).

## Team auto-install

Agents that support it get an `extraKnownMarketplaces` block (from
`examples/team-settings.json`) so teammates receive the marketplace automatically
when they trust the repo:

| Agent | Settings file |
| :--- | :--- |
| Claude Code | `.claude/settings.json` |
| GitHub Copilot | `.github/copilot/settings.json` |

See [Publish → Team auto-install](../guides/publish-to-github-or-gitlab.md#team-auto-install).

## Changing targets later

Edit `targets` in `agmk.json`, then run `agmk sync` (and `agmk build` if you
added `codex` or `cursor`). Removing a built target leaves its generated files
in place — delete them by hand if you no longer want them.
