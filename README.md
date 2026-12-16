<div align="center">

<img src="https://raw.githubusercontent.com/AGent-marketplace-KIT/cli/main/agmk.svg" alt="agmk — the isometric monolith logo" width="128" height="128" />

# **AG**ent **M**arketplace **K**it

**One canonical catalog → every AI coding agent → any Git forge.**

Scaffold and manage **plugin marketplaces for Claude Code · GitHub Copilot · OpenAI Codex · Cursor**,
with **portable Agent Plugins** for VS Code · Kiro · Antigravity,
distributed through **any Git host** — GitHub, GitLab, Bitbucket, Gitea, or a self‑hosted forge.

[![npm version](https://img.shields.io/npm/v/@agmkit/cli?color=6366f1&logo=npm&logoColor=white&label=agmk)](https://www.npmjs.com/package/@agmkit/cli)
[![npm downloads](https://img.shields.io/npm/dm/@agmkit/cli?color=a855f7&logo=npm&logoColor=white)](https://www.npmjs.com/package/@agmkit/cli)
[![CI](https://github.com/AGent-marketplace-KIT/cli/actions/workflows/ci.yml/badge.svg)](https://github.com/AGent-marketplace-KIT/cli/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/node/v/@agmkit/cli?color=339933&logo=node.js&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-ec4899.svg)](LICENSE)
[![Website](https://img.shields.io/badge/website-agmk-6366f1?logo=googlechrome&logoColor=white)](https://agent-marketplace-kit.github.io/)
[![Docs](https://img.shields.io/badge/docs-gitbook-3884FF?logo=gitbook&logoColor=white)](https://agent-marketplace-kit.gitbook.io/agmk-docs)

*`init` · `add` · `build` · `sync` · `bump` · `validate` · `repair` · `list`*

🌐 **Website:** [agent-marketplace-kit.github.io](https://agent-marketplace-kit.github.io/)
📖 **Documentation:** [agent-marketplace-kit.gitbook.io/agmk-docs](https://agent-marketplace-kit.gitbook.io/agmk-docs)

</div>

> [!NOTE]
> Unofficial community tool, not affiliated with Anthropic, GitHub, OpenAI, or Cursor.

<!-- -->

> [!TIP]
> 📚 **Full documentation lives at [agent-marketplace-kit.gitbook.io/agmk-docs](https://agent-marketplace-kit.gitbook.io/agmk-docs).**
> Guides, command reference, and end-to-end walkthroughs are maintained there.

Think **`ng` for Angular, but for agent plugin marketplaces**: `init` gives you a push‑ready repository, and `add` / `build` / `sync` / `bump` / `validate` / `repair` cover the whole life of the project afterwards.

---

## ✨ Why agmk

- 🧩 **Multi‑agent** — one repository serves Claude Code, GitHub Copilot and OpenAI Codex natively, Cursor through a generated registry, and VS Code, Kiro and Antigravity through portable [Agent Plugins](https://github.com/agentplugins/agent-plugins-spec).
- 🌐 **Forge‑agnostic** — distribute via GitHub, GitLab, Bitbucket, Gitea, or self‑hosted, with a plain `git push`.
- 📁 **One source of truth** — a single canonical `.claude-plugin/marketplace.json`; generated registries derive from it and never drift.
- 🔁 **Full lifecycle** — `init`, `add`, `build`, `sync`, `bump`, `validate`, `repair`, `list`.
- 🩺 **Self-repairing** — `agmk repair` detects and fixes known problems with deterministic rules (no network, no LLM), including everything agmk ≤ 0.10 generated wrong.
- 🔗 **Reference, vendor, or scaffold** — catalog a remote plugin **by reference** (no clone, the default), **vendor** a remote template into your repo with `--vendor`, or **scaffold** from a built-in / local template. Create a standalone plugin (no marketplace) with `init --plugin`.
- ✅ **CI‑ready** — generated GitHub Actions / GitLab CI, pinned to the exact agmk version, with `repair --check` + `build --check` gates.

---

## 📦 Installation

Requires **Node.js ≥ 22**. Run it on demand with `npx` (nothing to install), or install the CLI globally:

```bash
npx @agmkit/cli --help          # run without installing
npm install -g @agmkit/cli      # or install the `agmk` command globally
```

---

## 🚀 Quick start

Create and distribute your first marketplace in **four steps**:

```bash
npx @agmkit/cli init my-marketplace   # 1. scaffold a push-ready repository
cd my-marketplace
agmk add skill tdd-coach       # 2. add a plugin from a built-in template
agmk validate                  # 3. check the catalog is valid
git remote add origin <your-git-url>
git add -A && git commit -m "feat: initial marketplace" && git push -u origin main   # 4. distribute via git
```

That's the whole loop — once pushed, anyone can install your plugins straight from the repo (the per‑agent install command is in the **Create a marketplace for your agent** section below). `init` targets **Claude Code** and **GitHub Copilot** by default, and **OpenAI Codex** reads the same catalog; add `--agents cursor` (or `vscode`, `kiro`, `antigravity`) to serve more.

Step 2 has more shapes — reference a remote plugin without cloning it, vendor a template into your repo, or scaffold a plugin on its own with `agmk init --plugin`. All of them are laid out in **[Adding plugins](#-adding-plugins)**.

---

## 🧩 How agents consume your marketplace

agmk always writes **one canonical catalog** — `.claude-plugin/marketplace.json` — plus your plugins under `plugins/<name>/`. That catalog is the single source of truth. How each agent reads it falls into four groups:

```mermaid
flowchart TD
    DEV["agmk init · add · bump · sync · repair"] --> CAT[".claude-plugin/marketplace.json<br/>+ plugins/&lt;name&gt;<br/><b>— canonical catalog —</b>"]
    CAT -->|read as is, no build| NATIVE["🟢 Native<br/>Claude Code · GitHub Copilot · OpenAI Codex"]
    CAT -->|agmk build| GEN["⚙️ Generated registry<br/>Cursor (and Codex, for github sources)"]
    CAT -->|root plugin.json, Agent Plugins 1.0.0| PORT["📦 Portable plugins<br/>VS Code · Kiro · Antigravity"]
    CAT -.->|recorded only| INTENT["🚧 Intent only<br/>OpenCode · Windsurf"]
    NATIVE --> PUSH["git push → any forge"]
    GEN --> PUSH
    PORT --> PUSH
    PUSH --> INSTALL["🎉 consumers install your plugins"]
```

- 🟢 **Native (no build step)** — **Claude Code**, **GitHub Copilot** and **OpenAI Codex** read `.claude-plugin/marketplace.json` directly. Push the repo and it installs. Codex ignores the catalog's `github` sources: `agmk build --target codex` writes `.agents/plugins/marketplace.json`, which converts them and becomes the registry Codex reads.
- ⚙️ **Generated registry (`agmk build`)** — **Cursor** installs from its own committed registry, which `agmk build` derives from the same catalog. Run `agmk build` once; after that `add` / `bump` / `sync` keep it fresh automatically.
- 📦 **Portable plugins** — **VS Code**, **Kiro** and **Antigravity CLI** have no registry: they install plugins that follow the [Agent Plugins](https://github.com/agentplugins/agent-plugins-spec) standard. agmk's `skill` and `mcp` templates produce one (see [Portable plugins](#-portable-plugins-agent-plugins-10)).
- 🚧 **Intent only** — **OpenCode** and **Windsurf** can be passed to `--agents`: agmk records them and documents it, but generates nothing for them yet. See [Intent only](#-intent-only-opencode-windsurf).

> [!TIP]
> You can target several agents from a single repository — the plugin content under `plugins/` is shared across all of them.

---

## 🎯 Create a marketplace for your agent

Choose targets at init with `--agents`. Every flow ends with a normal `git push`; distribution works from any forge.

| Agent | Type | `agmk build`? | Consumers install with |
| :---- | :--- | :------------: | :--------------------- |
| **Claude Code** | 🟢 Native | — | `/plugin marketplace add …` |
| **GitHub Copilot CLI** | 🟢 Native | — | `copilot plugin marketplace add …` |
| **OpenAI Codex CLI** | 🟢 Native | optional (converts `github` sources) | `codex plugin marketplace add …` |
| **Cursor** | ⚙️ Generated | ✅ | Team Marketplace, or a clone in `~/.cursor/plugins/local` |
| **VS Code · Kiro · Antigravity CLI** | 📦 Portable plugins | — | install a portable plugin from the client |
| **OpenCode · Windsurf** | 🚧 Intent only | — | no install path yet — see [below](#-intent-only-opencode-windsurf) |

<details open>
<summary><b>🤖 Claude Code</b> — native, nothing to generate</summary>

<br/>

```bash
agmk init my-marketplace --agents claude-code
cd my-marketplace
agmk add skill my-skill
agmk validate
git remote add origin <your-git-url>
git add -A && git commit -m "feat: initial marketplace" && git push -u origin main
```

Consumers install in a Claude Code session:

```text
/plugin marketplace add <owner/repo or git URL>
/plugin install my-skill@my-marketplace
```

</details>

<details>
<summary><b>🐙 GitHub Copilot</b> — native, same repo as Claude Code, no build</summary>

<br/>

The default init already includes Copilot; to target it explicitly use `--agents copilot` (or `--agents claude-code,copilot`).

```bash
agmk init my-marketplace --agents claude-code,copilot
cd my-marketplace
agmk add skill my-skill
agmk validate
git add -A && git commit -m "feat: initial marketplace" && git push -u origin main
```

Consumers install from the shell (or with `/plugin marketplace add` inside a session):

```bash
copilot plugin marketplace add <owner/repo or git URL>
copilot plugin install my-skill@my-marketplace
```

</details>

<details>
<summary><b>🧠 OpenAI Codex</b> — native; <code>agmk build</code> adds the remote plugins</summary>

<br/>

Codex reads `.claude-plugin/marketplace.json` as is. It ignores `{"source": "github"}` entries, though: if your catalog references GitHub plugins, run `agmk build --target codex` — it writes `.agents/plugins/marketplace.json` with every catalog entry (GitHub sources converted to git URLs), which Codex then reads first.

```bash
agmk init my-marketplace --agents claude-code,codex
cd my-marketplace
agmk add skill my-skill
agmk build          # optional: .agents/plugins/marketplace.json + .codex-plugin/plugin.json mirrors
agmk validate
git add -A && git commit -m "feat: initial marketplace" && git push -u origin main
```

Consumers install with:

```bash
codex plugin marketplace add <owner/repo, git URL or path>
codex plugin add my-skill@my-marketplace     # or /plugins in a Codex session
```

</details>

<details>
<summary><b>🖱️ Cursor</b> — installs from a generated registry</summary>

<br/>

Cursor installs from a committed `.cursor-plugin/` registry generated by `agmk build`. It lists the plugins stored in the repository; remote entries are left out (with a warning naming them).

```bash
agmk init my-marketplace --agents claude-code,cursor
cd my-marketplace
agmk add skill my-skill
agmk build          # generates .cursor-plugin/marketplace.json + plugins/<name>/.cursor-plugin/plugin.json
agmk validate
git add -A && git commit -m "feat: initial marketplace" && git push -u origin main
```

Consumers add the repository as a **Team Marketplace** (Cursor Teams/Enterprise plan), or clone it into `~/.cursor/plugins/local`.

</details>

<details>
<summary><b>📦 VS Code · Kiro · Antigravity</b> — portable plugins</summary>

<br/>

These clients install plugins that follow the Agent Plugins standard. The `skill` and `mcp` templates produce one: a root `plugin.json` (and `mcp.json`) next to the Claude Code files.

```bash
agmk init my-marketplace --agents claude-code,vscode,kiro,antigravity
cd my-marketplace
agmk add skill my-skill     # plugins/my-skill/plugin.json + skills/
agmk add mcp my-server      # plugins/my-server/plugin.json + mcp.json
agmk validate               # checks them against the embedded Agent Plugins schemas
git add -A && git commit -m "feat: initial marketplace" && git push -u origin main
```

Consumers install `plugins/<name>/` from the client. Plugins with commands, agents or hooks are not portable.

</details>

<details>
<summary><b>🌈 Several agents at once</b> — one repository serves them all</summary>

<br/>

```bash
agmk init my-marketplace --agents claude-code,copilot,codex,cursor
cd my-marketplace
agmk add skill my-skill
agmk build          # generates the Cursor (and Codex) registries; Claude Code and Copilot need none
agmk validate
git add -A && git commit -m "feat: initial marketplace" && git push -u origin main
```

</details>

---

## 🛠️ Commands

| Command | What it does |
| :------ | :----------- |
| `agmk init [dir]` | Scaffolds a git-first marketplace: `.claude-plugin/marketplace.json` (fields every client knows), `agmk.json` (agmk's settings: plugin root, target agents), `plugins/`, `AGENTS.md`, a per-agent README, `examples/team-settings.json`, CI (GitHub Actions or GitLab CI), `.gitignore`, `git init`. Pick target agents with `--agents` (see **Target agents**). Non-interactive with `-y`. Refuses to run over an existing marketplace unless `--force` (plugin entries are kept; `README.md`, `AGENTS.md`, CI and `examples/team-settings.json` are never overwritten). Use **`--plugin [template]`** to instead scaffold a **standalone plugin** in `[dir]` — its own git repo, **no marketplace** — ready to reference from any catalog (see **Adding plugins**). |
| `agmk add <template\|spec> <name>` | Registers a plugin in the catalog and refreshes the README table and `AGENTS.md`. A **remote git source** — bare `owner/repo`, `gh:owner/repo`, `gl:owner/repo`, or any git URL (`//subdir`, `#ref` supported) — is **referenced by default** as an object `source` (`github` / `url` / `git-subdir`): nothing is cloned, the agent fetches it at install time. Pin it with `--ref <branch\|tag>` / `--sha <commit>`. A **built-in template** (`skill`, `command`, `agent`, `hook`, `mcp`) or a **local path** is scaffolded into `plugins/<name>/`; `skill` and `mcp` are portable (Agent Plugins root manifest, `--no-portable` to skip). Add **`--vendor`** to a remote source to clone and scaffold from it instead of referencing it. |
| `agmk build [--target] [--check]` | Generates the registries for **Cursor** and **Codex** from the catalog entries (remote ones included): their committed `marketplace.json` + filtered per-plugin manifest mirrors. Default targets: the buildable ones in `agmk.json`; `--target codex,cursor` overrides. `--check` fails on drift (CI). |
| `agmk bump [plugin] [level]` | Bumps a plugin version from conventional commits scoped to its directory since the last `<plugin>@x.y.z` tag (`feat`→minor, breaking→major, else patch), or an explicit `major\|minor\|patch`. Prepends a dated entry to `plugins/<name>/CHANGELOG.md`. `--tag` commits only the files it changed, and tags; `--dry-run` previews. Catalog, README, `AGENTS.md`, Agent Plugins manifest and built registries stay in sync. |
| `agmk sync` | Reconciles the catalog with what's on disk. Source of truth: each plugin's `.claude-plugin/plugin.json`. Adds missing entries at the end (the order is kept), fixes drift, flags orphans and unreadable manifests, regenerates the README table and the `AGENTS.md` plugin list, refreshes Agent Plugins manifests and already-built registries. |
| `agmk validate [--strict]` | Offline checks — JSON with line/column, names (kebab-case, reserved, ≤ 64), emails, sources, manifests, Agent Plugins 1.0.0 (embedded schemas and the rules beyond them), Agent Skills, frontmatters, hook scripts, every `repair` rule — plus `claude plugin validate` on the marketplace and each plugin when the Claude Code CLI is installed (`--strict` forwarded). Non-zero exit on error — CI-ready. |
| `agmk repair [--apply]` | Detects and fixes known problems with deterministic rules (R01–R17): invalid manifests or frontmatters written by agmk ≤ 0.10, non-executable hooks, broken CI, legacy catalog keys, drift, team settings, stale registries. Prints a plan by default; `--apply` writes the safe corrections; `--check` is the CI gate. See **[Repairing a marketplace](#-repairing-a-marketplace)**. |
| `agmk list` | Lists available plugin templates. |

---

## 🤖 Target agents

`agmk init --agents <list>` records the agents you want to serve in `agmk.json` and adapts the scaffold. Default: `claude-code,copilot`.

| Tier | Agents | How agmk serves them |
| :--- | :----- | :------------------- |
| **1 · Native** | Claude Code, GitHub Copilot CLI, OpenAI Codex CLI | The catalog is read as is — per-agent install docs and the team-settings path are wired at init. Codex: `agmk build --target codex` adds the remote GitHub plugins. |
| **2 · Generated registry** | Cursor | `agmk build` generates the committed registry + per-plugin manifest mirrors from the catalog. `sync`/`add`/`bump` keep it fresh once built. |
| **3 · Portable plugins** | VS Code, Kiro, Antigravity CLI | Install the portable plugins (Agent Plugins root `plugin.json`) from the client. |
| **4 · Intent only** | OpenCode, Windsurf | Recorded in `agmk.json` and documented in the README — nothing is generated. |

Ids: `claude-code`, `copilot`, `codex`, `cursor`, `vscode`, `kiro`, `antigravity`, `opencode`, `windsurf`. `gemini` is a deprecated alias of `antigravity` (Gemini CLI no longer responds for personal accounts since 2026-06-18).

Every init also writes a root `AGENTS.md`, read natively by most agents for repository context.

---

## 📦 Portable plugins (Agent Plugins 1.0.0)

[Agent Plugins](https://github.com/agentplugins/agent-plugins-spec) is a vendor-neutral plugin format — a root `plugin.json`, `skills/` and `mcp.json` — read by Copilot, Cursor, Codex, VS Code, Kiro and Antigravity. Claude Code ignores it and keeps reading `.claude-plugin/plugin.json` and `.mcp.json`, so a portable plugin carries both. agmk implements the published **Agent Plugins 1.0.0** specification only: any other `$schema` version is reported, and nothing from the 1.1.0 working draft (root `hooks.json`, plugin icon, `extensions` on MCP servers) is generated.

- `agmk add skill` and `agmk add mcp` write the root `plugin.json` (and `mcp.json`) next to the Claude Code files; `--no-portable` skips them.
- `.claude-plugin/plugin.json` stays the **source of truth**: `sync` and `bump` refresh the root manifest from it.
- `command`, `agent` and `hook` plugins get **no** root manifest: when one exists, Copilot loads only `skills/` and `mcp.json` and would drop their components.
- The bundled MCP server is launched as `node ./servers/<name>.mjs` — a relative path, because Cursor does not expand `${PLUGIN_ROOT}`.
- `agmk validate` checks both files against the Agent Plugins 1.0.0 schemas embedded in the package (never downloaded), plus what the schemas cannot express: one-token MCP commands, paths that stay inside the plugin (symbolic links included), https URLs without credentials, valid HTTP header fields, no secrets in `headers`/`env`, `sse` flagged as optional (Codex and Antigravity do not support it), and [Agent Skills](https://agentskills.io/specification) conformance of every skill (name format, description ≤ 1 024 characters, only the Agent Skills frontmatter fields in a portable plugin — clients skip a skill that does not conform).
- `agmk repair --spec 1.0.0` adds the files to existing portable plugins; `agmk repair --apply` generates `mcp.json` when a portable plugin's servers are only in `.mcp.json`, and `validate` reports when the two drift apart.
- Per [agent-plugins.org](https://agent-plugins.org/compatible-clients), Agent Plugins are loaded by VS Code, Cursor, GitHub Copilot, ChatGPT & Codex, Kiro and Google Antigravity, among others.

Details: [Portable plugins](https://agent-marketplace-kit.gitbook.io/agmk-docs/guides/portable-plugins).

---

## 🚧 Intent only (OpenCode, Windsurf)

`--agents` accepts `opencode` and `windsurf`, but **agmk cannot make a marketplace installable from these agents today**. Passing them records the id in `agmk.json` and writes an install note in the README; nothing is generated.

The reason is structural: these agents have **no marketplace or registry concept**. They only read local file trees — `.windsurf/rules/` and `.windsurf/workflows/` for Windsurf, `.opencode/skills/` (plus `.claude/skills/`) for OpenCode. Supporting them means installing files into the *consumer's* project rather than publishing a catalog — a different distribution model, not merely another generator. If you need one of these agents today, copy the plugin content into the relevant directory by hand.

---

## 🔄 Keeping registries fresh

Generation is opt-in: run `agmk build` once to enable Cursor (or Codex). From then on, `agmk add`, `agmk bump`, and `agmk sync` refresh the generated registries automatically, so they never drift as plugins change. In CI, run `agmk build --check` to fail the build if a committed registry is out of date (the generated GitHub Actions / GitLab CI workflows already do this).

---

## 🩺 Repairing a marketplace

`agmk repair` runs 17 deterministic rules (R01–R17) — no network, no LLM, same input → same output, and a second run changes nothing. It is the upgrade path for marketplaces generated by agmk ≤ 0.10.0:

```bash
npx @agmkit/cli@latest repair            # diagnosis and plan, nothing written (exit 1 if anything is found)
npx @agmkit/cli@latest repair --apply    # write the safe corrections, then re-check
git diff                                 # review before committing
```

It rebuilds `plugin.json` files and frontmatters broken by quotes or backslashes, makes hook scripts executable (on disk and in the git index), fixes `npx agmk` in CI, moves `metadata.pluginRoot` / `metadata.targets` to `agmk.json`, normalizes source paths, re-syncs the catalog and the docs, fixes `"source": "url"` team settings, aligns Agent Plugins manifests, and regenerates stale registries. Corrections that change behaviour need `--unsafe` (removing an orphan entry, renaming a skill); `--spec 1.0.0` adds Agent Plugins files to portable plugins. `--apply` refuses a modified git tree (or a non-git directory) unless `--force`, and backs up changed files outside git. `--check` is the CI gate; `--json` gives a machine report.

---

## ⚙️ `agmk.json`

agmk's own settings live in `agmk.json` at the marketplace root, out of the catalog that clients validate:

```json
{
  "pluginRoot": "./plugins",
  "targets": ["claude-code", "copilot"]
}
```

Catalogs written by agmk ≤ 0.10 kept them in `metadata.pluginRoot` / `metadata.targets`; they are still read there, and `agmk repair --apply` moves them.

---

## 📝 Generated documentation

agmk maintains a small set of human-facing docs derived from the canonical catalog, so they never drift:

- **README plugin table** and **`AGENTS.md` plugin list** — regenerated between `<!-- agmk:plugins:start -->` / `<!-- agmk:plugins:end -->` markers on every mutating command (`add`, `bump`, `sync`). The name links to a plugin's `homepage` when set, and a `Keywords` column appears when any plugin declares keywords. Drop the same markers into any Markdown file to have that list maintained there too.
- **Per-plugin `CHANGELOG.md`** — `agmk bump` prepends a dated, newest-on-top entry built from the conventional commits it analyses, so each plugin carries its own release history (committed alongside the bump with `--tag`).

Everything derives from `.claude-plugin/marketplace.json` and the per-plugin manifests — edit those (or run `agmk sync`) and the docs follow.

---

## 📥 Adding plugins

A plugin can live **inside** your marketplace (its files committed next to the catalog) or **outside** it (kept in its own repo and fetched by the agent at install time). `agmk add` handles both; `agmk init --plugin` scaffolds a plugin as a standalone repo. The table maps each intent to a command and the `source` it writes to `marketplace.json`:

| You want to… | Command | Resulting `source` | Files copied in? |
| :----------- | :------ | :----------------- | :--------------- |
| Scaffold a new plugin from a **built-in** template | `agmk add skill my-skill` | `"./plugins/my-skill"` | ✅ scaffolded |
| Scaffold from a **local** template directory | `agmk add ./templates/hook-guard no-secrets` | `"./plugins/no-secrets"` | ✅ scaffolded |
| Create a plugin **without a marketplace** | `agmk init --plugin skill my-skill` | *(its own repo)* | ✅ scaffolded |
| Reference a repo that **is a plugin** (GitHub) | `agmk add acme/deploy deploy` | `{ "source": "github", "repo": … }` | ❌ referenced |
| Reference a repo that **is a plugin** (any forge) | `agmk add https://gitlab.com/team/plugin.git gl` | `{ "source": "url", "url": … }` | ❌ referenced |
| Reference a plugin **inside a marketplace/monorepo** | `agmk add "https://gitlab.com/team/marketplace.git//my-plugin" my-plugin` | `{ "source": "git-subdir", "url": …, "path": "my-plugin" }` | ❌ referenced |
| **Vendor** a remote template into your marketplace | `agmk add gh:my-org/templates/kata-fr gilded-rose --vendor` | `"./plugins/gilded-rose"` | ✅ cloned + scaffolded |

Rule of thumb: **a remote git source is referenced by default** (no clone); pass **`--vendor`** only when you want its files copied into your repo.

### Local plugins (scaffolded)

Built-in templates (`skill`, `command`, `agent`, `hook`, `mcp`) and local paths are scaffolded into `plugins/<name>/` and registered with a relative `"./plugins/<name>"` source:

```bash
agmk add skill tdd-coach                       # built-in template
agmk add ./shared-templates/hook-guard guard   # a local template directory
```

A **template** is any directory containing `.claude-plugin/plugin.json` (adopted, `name` rewritten) or `plugin.json.tpl`. Files ending in `.tpl` are rendered with `{{pluginName}}`, `{{pluginTitle}}`, `{{description}}`, `{{authorName}}` — in contents **and** in file/directory names. Executable bits are preserved.

To create a plugin on its own, **outside any marketplace**, use `init --plugin`. It writes just `.claude-plugin/plugin.json` + the template content and makes the folder its own git repo (unless it's already inside one, e.g. dropped into a marketplace's `plugins/`):

```bash
agmk init --plugin skill ./my-skill            # standalone plugin repo, no marketplace
# push it somewhere, then reference it from any marketplace:
agmk add my-org/my-skill my-skill              # (run inside a marketplace project)
```

### Remote plugins (referenced — the default)

When the spec is a **remote git repo**, agmk writes an object `source` the agent resolves at install time — **nothing is cloned**, no files are added to your marketplace. The spec grammar (bare `owner/repo`, `gh:`/`gl:` shorthands, git URLs, `//subdir`, `#ref`) maps to the schema's three git forms:

```bash
# The repo IS the plugin (its .claude-plugin/plugin.json is at the root):
agmk add acme/deploy-plugin deploy                    # → { "source": "github", "repo": "acme/deploy-plugin" }
agmk add https://gitlab.com/team/plugin.git gl-tools  # → { "source": "url", "url": "https://gitlab.com/team/plugin.git" }

# The plugin is a SUBDIRECTORY of a bigger repo — a marketplace or a monorepo.
# Point at the plugin's folder (it must contain .claude-plugin/plugin.json):
agmk add "https://gitlab.com/team/marketplace.git//my-plugin" my-plugin
#   → { "source": "git-subdir", "url": "https://gitlab.com/team/marketplace.git", "path": "my-plugin" }
```

Pin any referenced source to a branch/tag with `--ref` (or `#ref` in the spec) and to an exact commit with `--sha <40-hex>`:

```bash
agmk add acme/deploy-plugin deploy --ref v2.0.0 --sha a1b2c3…  # or  agmk add acme/deploy-plugin#v2.0.0 deploy
```

> **Referencing vs. consuming.** `git-subdir` points **directly at a plugin folder** — it does *not* read that repo's own `marketplace.json`. Use it to **re-catalog one plugin** from someone else's marketplace into yours. If you only want to *use* their plugins, add their marketplace directly instead: `/plugin marketplace add team/marketplace` then `/plugin install my-plugin@their-marketplace`.

### Vendoring a remote template (`--vendor`)

Add **`--vendor`** to a remote spec to treat the repo as a **template**: agmk clones it (shallow), renders its `.tpl` files, and copies the result into `plugins/<name>/` — so the plugin now lives in, and releases with, your marketplace (relative `"./plugins/<name>"` source). Use it to seed a plugin from a shared team template:

```bash
agmk add gh:my-org/plugin-templates/kata-fr gilded-rose --vendor
agmk add "https://gitlab.company.io/craft/templates//skill-ddd#v2" tactical-ddd --vendor
```

Pin the vendored clone with `#ref` in the spec (as above). The clone's `.git` is never copied into the plugin.

---

## 🌐 Forge-agnostic by design

`init` parses your git remote (https, ssh, scp-style) regardless of host. On github.com it uses the `owner/repo` shorthand and `{"source": "github"}` team settings; everywhere else it emits the git URL form and `{"source": "git", "url": …}` team settings — which every supported agent accepts for any forge.

---

## 👥 Team setup (automatic installation)

`init` writes `examples/team-settings.json` with an `extraKnownMarketplaces` block. Drop it into the settings file for each agent so teammates get the marketplace automatically when they trust the repository — `.claude/settings.json` for Claude Code, `.github/copilot/settings.json` for GitHub Copilot.

---

## 🧪 Development

Requires **Node.js ≥ 22**. Clone, install, and run the same gate CI does:

```bash
npm install
npm run typecheck     # tsc --noEmit
npm run lint          # biome check   (lint:fix to autofix)
npm test              # vitest run
npm run build         # tsup → dist/index.js
node dist/index.js --help   # run the built CLI
```

Tests live next to the code as `*.test.ts` and cover both the pure `lib/` helpers and the command layer via temp-directory fixtures; `repair` is tested against `test/fixtures/repair/` (a broken tree and its expected repair per rule, cases that must stay untouched, and a marketplace frozen from agmk 0.10.0). The Claude CLI is stubbed in `validate` tests so they stay hermetic; the end-to-end tests run `claude plugin validate` when it is installed. CI runs the gate on Node 22.x and 24.x.

CI also runs an **install check** (`scripts/agent-install-check.mjs`, on every push and pull request with pinned client versions, and weekly on the latest ones): agmk creates a marketplace targeting every agent, with one plugin per template and tricky values, which must pass `validate` and `repair --check`; it is then installed for real with **Claude Code**, **GitHub Copilot CLI** and **OpenAI Codex CLI**, each in an isolated home. For Cursor, VS Code, Kiro and Antigravity, which have no headless install command, it validates what they consume: the Cursor registry, the portable plugins against the schemas published on agent-plugins.org, and the skills with the Agent Skills reference validator (`skills-ref`). Run it locally after `npm run build`:

```bash
npm install -g @anthropic-ai/claude-code @github/copilot @openai/codex && pip install skills-ref
node scripts/agent-install-check.mjs   # skips the clients that are not installed
```

---

## 📄 License

[MIT](LICENSE) © fair3n

<div align="center">
<sub>Built for the age of AI coding agents. Ship a marketplace, not a config.</sub>
</div>
