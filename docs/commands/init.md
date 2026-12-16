---
description: Scaffold a new plugin marketplace, or a standalone plugin.
---

# agmk init

Scaffold a new, push-ready plugin marketplace (git-first) — or, with `--plugin`,
a standalone plugin with no marketplace around it.

```bash
agmk init [dir] [options]
```

## Arguments

| Argument | Description |
| :--- | :--- |
| `[dir]` | Target directory. Defaults to the current directory. Created if missing. |

## Options

| Option | Description |
| :--- | :--- |
| `-n, --name <name>` | Marketplace (or plugin) name, kebab-case. Defaults to the directory name. |
| `-o, --owner <owner>` | Owner / author name. |
| `-e, --email <email>` | Owner email. |
| `-d, --description <text>` | Marketplace (or plugin) description. |
| `-r, --repo <url>` | Git remote URL (any forge). Used to fill in install docs and team settings. |
| `--ci <ci>` | CI workflow: `github` \| `gitlab` \| `none`. Default `github`. |
| `--agents <list>` | Comma-separated target agents. Default `claude-code,copilot`. |
| `--plugin [template]` | Scaffold a **standalone plugin** in `[dir]` instead of a marketplace. |
| `--no-portable` | With `--plugin skill` or `--plugin mcp`: do not write the Agent Plugins root `plugin.json` (see [`agmk add`](add.md)). |
| `-y, --yes` | Non-interactive: accept defaults for anything not passed. |
| `--force` | Re-run over an existing marketplace. The catalog header is rewritten and its plugin entries are kept; existing files are never overwritten (see below). |

Known agent ids for `--agents`: `claude-code`, `copilot`, `codex`, `cursor`,
`vscode`, `kiro`, `antigravity`, `opencode`, `windsurf` (see
[Target agents](../reference/target-agents.md)). `gemini` is a deprecated alias
of `antigravity`. Unknown ids are ignored with a warning. `--email` must be an
address Copilot accepts (a TLD of at least 2 characters), or `init` stops.

## What it scaffolds (marketplace mode)

```
<dir>/
├── .claude-plugin/marketplace.json   # $schema, name, owner, description, metadata{version:"1.0.0"}, plugins:[]
├── agmk.json                         # agmk's settings: pluginRoot, targets
├── plugins/.gitkeep
├── README.md                         # install + team sections composed from --agents
├── AGENTS.md                         # repo context for agents
├── examples/team-settings.json       # extraKnownMarketplaces block
├── .github/workflows/validate.yml    # or .gitlab-ci.yml (--ci gitlab); none with --ci none
└── .gitignore
```

* Local plugins go under `plugins/`. `init` does **not** write
  `metadata.pluginRoot`: Copilot prefixes it to every source, so with
  `./plugins/<name>` sources it would look for `plugins/plugins/<name>`.
* The generated CI runs the CLI pinned to the exact version that generated it
  (`npx --yes @agmkit/cli@<version> validate`), on Node 24.
* The team-settings block uses `{"source": "github", "repo": …}` on github.com
  and `{"source": "git", "url": …}` on any other forge.

* Runs `git init` automatically (unless already inside a repo).
* **Interactive mode** additionally offers to add a starter plugin (runs
  [`agmk add`](add.md) for you).
* Rejects the [reserved marketplace names](../guides/create-a-marketplace.md#reserved-names).

### Existing marketplace

`init` refuses to run where `.claude-plugin/marketplace.json` already exists
(exit code 1) — it would otherwise replace the catalog. With `--force` it
rewrites the catalog header (name, owner, metadata) and **keeps the existing
plugin entries**. Even with `--force`, these files are never overwritten when
they exist; they are skipped and listed at the end: `README.md`, `AGENTS.md`,
`examples/team-settings.json`, `.github/workflows/validate.yml`,
`.gitlab-ci.yml`. An existing `.gitignore` only gets the lines it is missing
(`node_modules/`, `.DS_Store`, `*.log`).

## Standalone plugin mode (`--plugin`)

```bash
agmk init --plugin skill ./my-skill
agmk init --plugin ./my-template ./my-plugin
```

Scaffolds just `.claude-plugin/plugin.json` + the template content and makes the
folder its own git repo (unless it is already inside one) — **no marketplace**.
The template value accepts the same specs as [`agmk add`](add.md): a built-in
name (`skill`, `command`, `agent`, `hook`, `mcp`), a local path, or a remote git
spec. If omitted, agmk prompts (or defaults to `skill` with `-y`). Push the
result and reference it from any catalog — see
[Add a remote plugin](../guides/add-a-remote-plugin.md).

## Examples

```bash
# Interactive, into a new folder
agmk init my-marketplace

# Fully non-interactive, GitLab CI, four agents
agmk init my-marketplace -y \
  --owner "Ada" --repo https://gitlab.com/ada/my-marketplace.git \
  --ci gitlab --agents claude-code,copilot,codex,cursor

# A standalone skill plugin, no marketplace
agmk init --plugin skill ./tdd-coach
```

## See also

* Guide: [Create a marketplace](../guides/create-a-marketplace.md)
* [`agmk add`](add.md) · [Target agents](../reference/target-agents.md)
