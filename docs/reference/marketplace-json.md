---
description: The canonical catalog file and the per-plugin manifest.
---

# marketplace.json

`.claude-plugin/marketplace.json` is the **canonical catalog** — the single
source of truth every command reads and writes. It follows the official
[Claude Code marketplace schema](https://json.schemastore.org/claude-code-marketplace.json).
Prefer letting agmk maintain it; edit by hand only for fields agmk does not
manage (then run [`agmk sync`](../commands/sync.md)).

## Shape

```jsonc
{
  "$schema": "https://json.schemastore.org/claude-code-marketplace.json",
  "name": "my-marketplace",
  "owner": {
    "name": "Ada Lovelace",
    "email": "ada@example.com"
  },
  "description": "A curated collection of agent plugins.",
  "metadata": {
    "version": "1.0.0"
  },
  "plugins": [
    // local plugin — files committed under plugins/<name>/
    {
      "name": "tdd-coach",
      "source": "./plugins/tdd-coach",
      "description": "Coaches a strict red-green-refactor loop.",
      "version": "0.2.0"
    },
    // remote plugin — referenced, fetched by the agent at install time
    {
      "name": "deploy",
      "source": { "source": "github", "repo": "acme/deploy-plugin", "ref": "v2.0.0" },
      "description": "One-command deploys."
    }
  ]
}
```

agmk's own settings (plugin root, target agents) are not in the catalog: they
live in [`agmk.json`](agmk-json.md).

## Top-level fields

| Field | Type | Notes |
| :--- | :--- | :--- |
| `$schema` | string | The marketplace schema URL. Set by `init`. |
| `name` | string | Marketplace name, kebab-case. Not a [reserved name](../guides/create-a-marketplace.md#reserved-names). |
| `owner` | object | `{ name, email?, url? }`. |
| `description` | string | Marketplace description (where Claude Code reads it). `init` writes it here. |
| `metadata` | object | See below. |
| `plugins` | array | Catalog entries. `sync` keeps their order and appends new plugins at the end. |
| `renames` | object | Optional. `agmk repair --unsafe` records a removed orphan entry as `"<name>": null`. |

### `metadata`

| Field | Type | Notes |
| :--- | :--- | :--- |
| `description` | string | Legacy location of the description (still read as a fallback). |
| `version` | string | Marketplace version. `init` starts at `1.0.0`. |
| `pluginRoot` | string | Where local plugins live. Default `./plugins`. **Not written by `init`**: Copilot prefixes it to every source, so `./plugins/x` becomes `plugins/plugins/x` and the install fails. Remove it if all your sources start with `./` (`agmk validate` warns). |
| `targets` | string[] | **Legacy** (agmk ≤ 0.10): now in [`agmk.json`](agmk-json.md). Still read when `agmk.json` does not set it; `claude plugin validate --strict` rejects it, and `agmk repair --apply` moves it. |

## Plugin entries

Each entry needs a `name` and a `source`; the rest are optional and, for local
plugins, mirrored from the plugin's manifest by `sync`.

| Field | Type | Notes |
| :--- | :--- | :--- |
| `name` | string | Plugin name, kebab-case, unique in the catalog. |
| `source` | string \| object | Where the plugin's files come from — see below. |
| `description` | string | One-line summary. |
| `version` | string | Semver. For local plugins, mirrored from the manifest; bumped by [`agmk bump`](../commands/bump.md). |
| `author` | object | `{ name, email?, url? }`. |
| `keywords` | string[] | Adds a Keywords column to the generated README table. |
| `homepage` | string | Linked from the plugin's name in the README table. |
| `category` | string | Optional grouping. |

### `source` forms

**Local (string)** — files committed in your repo, relative to the marketplace
root (must start with `./`):

```json
"source": "./plugins/tdd-coach"
```

**Remote (object)** — referenced, nothing copied; the agent fetches at install
time. Three forms, each optionally pinned with `ref` (branch/tag) and/or `sha`
(40-hex commit):

```jsonc
{ "source": "github", "repo": "acme/deploy-plugin", "ref": "v2.0.0" }
{ "source": "url",    "url": "https://gitlab.com/team/plugin.git" }
{ "source": "git-subdir", "url": "https://gitlab.com/team/marketplace.git", "path": "my-plugin" }
```

agmk writes these for you from an [`agmk add`](../commands/add.md) spec — see
[Template & source spec](template-spec.md).

## The per-plugin manifest

Each local plugin carries `plugins/<name>/.claude-plugin/plugin.json`. **It is the
source of truth** for that plugin — `sync` copies its fields up into the catalog,
and `bump` writes its `version`.

```jsonc
{
  "name": "tdd-coach",
  "version": "0.2.0",
  "description": "Coaches a strict red-green-refactor loop.",
  "author": { "name": "Ada Lovelace" },
  "keywords": ["testing", "tdd"],
  "homepage": "https://github.com/ada/my-marketplace/tree/main/plugins/tdd-coach"
}
```

## Files agmk generates (do not hand-edit)

| Path | Written by | For |
| :--- | :--- | :--- |
| `.agents/plugins/marketplace.json` | `build` | Codex registry |
| `plugins/<name>/.codex-plugin/plugin.json` | `build` | Codex per-plugin mirror |
| `.cursor-plugin/marketplace.json` | `build` | Cursor registry |
| `plugins/<name>/.cursor-plugin/plugin.json` | `build` | Cursor per-plugin mirror |
| README plugin table / `AGENTS.md` list | `sync` (and `add`/`bump`) | humans & agents |

Change the catalog or manifests and re-run the relevant command; the generated
files follow.
