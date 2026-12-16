---
description: The catalog, plugins, sources, and agent tiers — the model behind every command.
---

# Core concepts

A few ideas explain everything agmk does. Read this once and the commands stop
being magic.

## The canonical catalog

A marketplace is a git repository with **one source of truth**:

```
my-marketplace/
├── .claude-plugin/
│   └── marketplace.json      ← the canonical catalog
├── plugins/                  ← local plugins live here
│   └── tdd-coach/
│       └── .claude-plugin/
│           └── plugin.json   ← that plugin's manifest
├── AGENTS.md                 ← repo context, read natively by most agents
├── README.md                 ← human docs (plugin table auto-maintained)
└── examples/team-settings.json
```

`marketplace.json` lists every plugin. Native agents read it directly; generated
registries (for Codex/Cursor) are derived from it. You never hand-edit the
derived files — see [marketplace.json](../reference/marketplace-json.md).

## Plugins: local vs. remote

A catalog entry's **`source`** decides where the plugin's files live. This is the
single most important distinction in agmk.

| | **Local plugin** | **Remote (referenced) plugin** |
| :--- | :--- | :--- |
| Files | committed inside your repo under `plugins/<name>/` | stay in **their own repo**, nothing is copied |
| `source` | a relative string, e.g. `"./plugins/tdd-coach"` | an object, e.g. `{ "source": "github", "repo": "acme/deploy" }` |
| Fetched | it is already there | by the agent, at install time |
| Created with | `agmk add skill …` / `agmk add ./tpl …` | `agmk add acme/deploy …` |
| Versioned with | `agmk bump` (you own it) | upstream owns the version |

A **remote git source is referenced by default** — no clone, no copy. Add
`--vendor` only when you want the upstream files copied into your repo (it then
becomes a local plugin). See [Add a local plugin](../guides/add-a-local-plugin.md)
and [Add a remote plugin](../guides/add-a-remote-plugin.md).

## Templates

When you scaffold a **local** plugin you start from a *template*. agmk ships
five built-ins:

| Template | What the plugin exposes |
| :--- | :--- |
| `skill` | an Agent Skill (`SKILL.md`) — knowledge or a repeatable procedure loaded on demand |
| `command` | a slash command (`commands/<name>.md`) invoked as `/<plugin>:<name>` |
| `agent` | a subagent (`agents/<name>.md`) — a named specialist with its own instructions |
| `hook` | an event handler (`hooks/hooks.json` + script) for Claude Code lifecycle events |
| `mcp` | a bundled MCP server (`.mcp.json` + a zero-dependency Node stdio server) |

You can also scaffold from a **local directory** or a **remote git repo used as a
template**. Any directory with a `.claude-plugin/plugin.json` (or a
`plugin.json.tpl`) is a valid template. See
[Template & source spec](../reference/template-spec.md).

## Target agents and tiers

`agmk init --agents <list>` records which agents you serve (in `agmk.json`).
Agents fall into tiers by what the marketplace needs to serve them:

| Tier | Agents | How agmk serves them |
| :--- | :--- | :--- |
| **1 · Native** | Claude Code, GitHub Copilot CLI, OpenAI Codex CLI | read `marketplace.json` as is — nothing to generate |
| **2 · Generated registry** | Cursor | `agmk build` writes a committed registry derived from the catalog |
| **3 · Portable plugins** | VS Code, Kiro, Antigravity CLI | install plugins that follow the Agent Plugins standard (root `plugin.json`) |
| **4 · Intent only** | OpenCode, Windsurf | recorded and documented, nothing generated yet |

The default is `claude-code,copilot` (both tier 1). Cursor needs one
`agmk build`; after that `add` / `bump` / `sync` keep the registry fresh
automatically. Codex is native, but `agmk build --target codex` also lists the
catalog's `github` sources, which Codex ignores otherwise. See
[Target agents](../reference/target-agents.md).

## The lifecycle commands, at a glance

```
init ──► add ──► (build) ──► validate ──► git push
             ▲                                 │
             └──────── bump / sync ◄───────────┘
```

* **`init`** scaffolds the repository.
* **`add`** registers a plugin (local or remote).
* **`build`** generates the registries of Cursor (and Codex, for `github`
  sources).
* **`sync`** reconciles the catalog with what is on disk and refreshes generated
  docs/registries.
* **`bump`** versions a local plugin from its commits and updates everything
  downstream.
* **`validate`** gates the catalog for CI.
* **`repair`** detects and fixes known problems (`--apply`), and is the CI gate
  of generated marketplaces (`--check`).
* **`list`** shows the built-in templates.

Every command has its own page in the [Command reference](../commands/README.md).

## Generated docs never drift

agmk maintains a few human-facing artifacts from the catalog so they stay
correct:

* the **plugin table in `README.md`** and the **plugin list in `AGENTS.md`** are
  regenerated between `<!-- agmk:plugins:start -->` / `<!-- agmk:plugins:end -->`
  markers on every mutating command;
* each plugin's **`CHANGELOG.md`** gets a dated entry from `agmk bump`.

Edit the catalog or the per-plugin manifests (or run `agmk sync`) and the docs
follow.
