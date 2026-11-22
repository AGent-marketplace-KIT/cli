---
description: Scaffold a push-ready marketplace repository with agmk init.
---

# Create a marketplace

A marketplace is just a git repository with a canonical catalog. `agmk init`
builds the whole thing for you.

## Interactive (recommended the first time)

```bash
agmk init my-marketplace
cd my-marketplace
```

agmk asks for a name, owner, description, git remote, CI system, and target
agents, then offers to add a starter plugin. Press <kbd>Enter</kbd> to accept the
sensible defaults. If you omit the directory (`agmk init`), it scaffolds into
the current folder.

## Non-interactive (scripts / CI)

Pass everything up front and add `-y` to accept defaults for anything you did not
specify:

```bash
agmk init my-marketplace \
  --name my-marketplace \
  --owner "Ada Lovelace" \
  --email ada@example.com \
  --description "A curated collection of agent plugins." \
  --repo https://github.com/ada/my-marketplace.git \
  --ci github \
  --agents claude-code,copilot \
  -y
```

See every flag on the [`agmk init`](../commands/init.md) page.

## What gets created

```
my-marketplace/
├── .claude-plugin/
│   └── marketplace.json          # canonical catalog ($schema, owner, metadata, plugins: [])
├── plugins/
│   └── .gitkeep                   # your local plugins land here
├── AGENTS.md                      # repo context for agents (plugin list auto-maintained)
├── README.md                      # human docs (plugin table auto-maintained)
├── examples/
│   └── team-settings.json         # extraKnownMarketplaces block for teammates
├── .github/workflows/validate.yml # or .gitlab-ci.yml with --ci gitlab
└── .gitignore
```

`git init` runs automatically (unless the folder is already inside a repo). The
catalog starts with `metadata.version: "1.0.0"` and the `targets` you selected.
Local plugins live under `./plugins` by default; `init` does not write
`metadata.pluginRoot`, because Copilot prefixes it to every `./plugins/<name>`
source and then cannot find the plugins.

`init` refuses to run over an existing marketplace. Pass `--force` to re-run it:
the catalog keeps its plugin entries, and your `README.md`, `AGENTS.md`, CI file
and `examples/team-settings.json` are never overwritten. See
[`agmk init`](../commands/init.md#existing-marketplace).

## Choosing target agents

The `--agents` flag records who you serve and adapts the scaffold. Default:
`claude-code,copilot`.

```bash
agmk init my-marketplace --agents claude-code,copilot,codex,cursor
```

* **claude-code, copilot, codex** are *native* (tier 1) — nothing to generate
  (Codex: `agmk build --target codex` adds the remote GitHub plugins).
* **cursor** is *generated* (tier 2) — it needs `agmk build` once
  (see [Add a local plugin](add-a-local-plugin.md#registry-agents-run-agmk-build)).
* **vscode, kiro, antigravity** install *portable plugins* (tier 3) — see
  [Portable plugins](portable-plugins.md).
* **opencode, windsurf** are recorded as intent only (tier 4).

Targets are stored in [`agmk.json`](../reference/agmk-json.md). Change them
there later (then run `agmk sync` / `agmk build`).

## Choosing CI

* `--ci github` → `.github/workflows/validate.yml` (GitHub Actions)
* `--ci gitlab` → `.gitlab-ci.yml` (GitLab CI)
* `--ci none` → no CI file

Both workflows run `agmk repair --check` (everything `agmk validate` checks)
and `agmk build --check` to fail the pipeline if a generated registry drifts.
They call the CLI pinned to the version that generated them
(`npx --yes @agmkit/cli@<version>`).

## Reserved names

Claude Code reserves names for official, community and internal marketplaces.
`init` and `validate` reject them, and their variants (any case, a trailing
period, any symbol but `_` in place of a `-`: `claude.code.plugins` is
`claude-code-plugins`):

* official: `claude-code-marketplace`, `claude-code-plugins`,
  `claude-plugins-official`, `anthropic-marketplace`, `anthropic-plugins`,
  `agent-skills`, `anthropic-agent-skills`, `life-sciences`,
  `knowledge-work-plugins`, `claude-for-legal`, `claude-for-financial-services`,
  `financial-services-plugins`, `first-party-plugins`, `claude-tag-plugins`;
* community: `claude-community`, `claude-plugins-community`, `healthcare`;
* plugin directory: `anthropic-plugin-directory`, `claude-plugin-directory`;
* internal: `inline`, `builtin`, `skills-dir`, `synced`, `claude-plugin-test`;
* package managers: `npm`, `pip`, `uv`, `cargo`, `github`, `gh`;
* any name starting with `claudeai-`.

Plugin and marketplace names are limited to 64 characters.

## Bonus: a standalone plugin (no marketplace)

If you only want to build a **single plugin** to publish on its own — and let
other marketplaces reference it — use `--plugin` instead:

```bash
agmk init --plugin skill ./my-skill
```

This scaffolds just `.claude-plugin/plugin.json` + the template content and makes
the folder its own git repo — no marketplace around it. Push it, then reference
it from any catalog (see [Add a remote plugin](add-a-remote-plugin.md)).

## Next

Your repository is ready but empty. Add your first plugin:

* [Add a local plugin](add-a-local-plugin.md) — scaffold your own from a template
* [Add a remote plugin](add-a-remote-plugin.md) — reference someone else's repo
