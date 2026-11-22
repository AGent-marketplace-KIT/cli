---
description: Generate the Codex and Cursor registries from the catalog.
---

# agmk build

Generate the committed registries of the agents that do not read the Claude
catalog as is — Cursor, and Codex for the sources it ignores — derived from the
canonical catalog. Claude Code and GitHub Copilot need no build.

```bash
agmk build [options]
```

## Options

| Option | Description |
| :--- | :--- |
| `--target <list>` | Comma-separated targets to build. Default: the buildable targets listed in `agmk.json`. |
| `--check` | Verify generated artifacts are up to date; **non-zero exit on drift** (for CI). Writes nothing. |

Buildable targets: `codex`, `cursor`. Other ids are ignored with a warning.

## What it generates

**Codex** (`codex`):

```
.agents/plugins/marketplace.json                 # every catalog entry, in catalog order
plugins/<name>/.codex-plugin/plugin.json         # per local plugin (filtered manifest mirror)
```

**Cursor** (`cursor`):

```
.cursor-plugin/marketplace.json                  # the local plugins (path sources)
plugins/<name>/.cursor-plugin/plugin.json        # per local plugin (filtered manifest mirror)
```

The registries derive from the **catalog entries**, not from the folders on
disk: a plugin directory that is not in the catalog is not built (run
[`agmk sync`](sync.md) to add it), and remote plugins are included.

| Catalog source | Codex source |
| :--- | :--- |
| `"./plugins/x"` | `{ "source": "local", "path": "./plugins/x" }` |
| `{ "source": "github", "repo": "o/r", "ref"?, "sha"? }` | `{ "source": "url", "url": "https://github.com/o/r.git", "ref"?, "sha"? }` |
| `url`, `git-subdir`, `npm` | unchanged |
| anything else | left out, with a warning naming the entry |

Each Codex entry gets `policy` and `category` (the entry's, else
`Productivity`). Cursor only lists local plugins: remote entries are left out
with a warning naming them, on every build.

The per-plugin mirrors keep only the fields each client knows (Claude-only
fields such as `userConfig`, `lspServers` or `channels` are dropped):

* Cursor: `name`, `description`, `version`, `author`, `homepage`, `repository`,
  `license`, `keywords`, `logo`, `rules`, `agents`, `skills`, `commands`,
  `hooks`, `mcpServers`, `variables` — plus `"mcpServers": "./.mcp.json"` when
  the plugin has a `.mcp.json` and no `mcp.json` (Cursor reads `mcp.json` by
  default).
* Codex: `name`, `version`, `description`, `author`, `homepage`, `repository`,
  `license`, `keywords`, `skills`, `mcpServers`, `apps`, `hooks`, `interface` —
  plus `"skills": "./skills/"` and `"mcpServers": "./.mcp.json"` when the
  plugin has them and the manifest does not declare them.

A plugin with an Agent Plugins root `plugin.json` gets no Codex mirror: Codex
prefers the root manifest. An existing `.codex-plugin/plugin.json` is never
deleted; `build` only reports it is no longer needed. A plugin with Claude-format
hooks (`hooks/hooks.json`) is reported when building for Cursor, whose hook
events and structure differ; hooks are not translated.

**Commit the generated files** so consumers can install.

## Behavior

* With no `--target`, builds the buildable targets listed in `agmk.json`. If
  there are none, it prints a hint and does nothing.
* Generation is **opt-in**: run `agmk build` once to enable a target. After the
  first build, [`agmk add`](add.md), [`agmk bump`](bump.md), and
  [`agmk sync`](sync.md) refresh the already-built registries automatically, so
  they never drift.
* `--check` compares the on-disk files to what would be generated and reports
  `missing:` / `stale:` paths, exiting non-zero if any differ — the generated CI
  workflows run this.
* Output is deterministic (catalog order, stable key order), so `--check` only
  fails on real drift.

## Examples

```bash
agmk build                          # build the targets listed in agmk.json
agmk build --target codex,cursor    # build specific targets
agmk build --check                  # CI gate: fail if a committed registry is stale
```

## See also

* [Target agents](../reference/target-agents.md) ·
  [`agmk sync`](sync.md) · [`agmk validate`](validate.md)
