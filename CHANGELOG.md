# Changelog

## 0.11.0 — 2026-11-22

### Migration
After the update, run `npx @agmkit/cli@0.11.0 repair --apply` in your marketplace, then review the diff (`git diff`) before committing. It fixes what agmk ≤ 0.10.0 generated wrong — invalid `plugin.json` and frontmatters, non-executable hook scripts, `npx agmk` in CI, `metadata.pluginRoot`/`metadata.targets`, `"source": "url"` team settings — and regenerates stale registries.

### Added
- **`agmk repair`** — detects and fixes the known problems of a marketplace with 17 deterministic rules (R01–R17: no network, no LLM; same input, same output; a second run changes nothing). `agmk repair` prints the diagnosis and the plan and writes nothing; `--apply` writes the safe corrections, then re-runs the detection (exit 0 when nothing remains, 1 when problems remain, 2 if a safe correction did not hold); `--check` is the CI mode (everything `agmk validate` checks, including `claude plugin validate`). `--json` gives a machine report, `--only`/`--skip` restrict the rules, `--unsafe` allows the corrections to confirm (removing an orphan entry, renaming a skill), `--spec 1.0.0` generates the Agent Plugins files of portable plugins. `--apply` refuses a modified git tree (or a directory outside git) unless `--force`; outside git, the changed files are first copied to `.agmk/backup/<timestamp>/`. Writes are atomic, once per file, only when the content changes, keeping each JSON file's indentation and key order.
- `agmk validate` now reports the detections of every repair rule too (nothing is corrected), with the command that fixes each one.
- The generated CI runs `agmk repair --check` instead of `agmk validate`; the generated README and `AGENTS.md` mention `agmk repair`.
- **`agmk.json`** at the marketplace root holds agmk's own settings, `pluginRoot` and `targets`, out of the catalog that clients validate (`claude plugin validate --strict` rejected `metadata.targets`, so `agmk validate --strict` always failed). Each key is read from `agmk.json` first, then from its pre-0.11 location (`metadata.pluginRoot`, `metadata.targets`), then defaults; agmk only writes `agmk.json`. `agmk validate` points at the legacy location and the command to fix it.
- **Full list of reserved marketplace names** (30 names, the `claudeai-` prefix, and variants: case, trailing period, any symbol but `_` in place of `-`, so `claude.code.plugins` or `GitHub` are refused). Plugin and marketplace names are limited to 64 characters.
- **Email validation** (B12): `init --email`, the interactive prompt and `agmk validate` (error) apply the rule Copilot uses for `owner.email`; it rejects the whole marketplace otherwise. A plugin's `author.email` gets a warning.

- **Agent tiers updated.** Codex moves to tier 1 (it reads `.claude-plugin/marketplace.json`; install with `codex plugin marketplace add`). Cursor stays tier 2 (Team Marketplace or `~/.cursor/plugins/local`, registry from `agmk build`). New tier 3 for Agent Plugins clients — `vscode`, `kiro`, `antigravity` — which install portable plugins. OpenCode and Windsurf are tier 4 (intent only). `gemini` is a deprecated alias of `antigravity` (Gemini CLI no longer responds for personal accounts since 2026-06-18).

- **Portable plugins (Agent Plugins 1.0.0).** The `skill` and `mcp` templates now also produce a root `plugin.json` (and, for `mcp`, an `mcp.json`) following the [Agent Plugins](https://github.com/agentplugins/agent-plugins-spec) standard, read by Copilot, Cursor, Codex, VS Code, Kiro and Antigravity, next to the Claude Code files. `command`, `agent` and `hook` plugins get none (Copilot would drop their components). `.claude-plugin/plugin.json` stays the source of truth: `sync` and `bump` refresh an existing root manifest, never create one. `--no-portable` (on `add` and `init --plugin`) opts out. Templates may ship only an Agent Plugins `plugin.json`; the Claude manifest is generated from it, and `sync` picks up such plugins.
- **Offline validation** in `agmk validate`, with the Agent Plugins 1.0.0 schemas embedded in the package (Apache-2.0, see `schemas/agent-plugins/NOTICE`; never downloaded): root `plugin.json` and `mcp.json` against the schemas and their versions, portability, strict-YAML frontmatters, Agent Skills rules (`name` = directory, `description` ≤ 1 024 characters) and executable hook scripts (on disk and in the git index). `claude plugin validate` now also runs on each local plugin.
- **Agent Plugins and Agent Skills conformance** (audit against [agent-plugins.org](https://agent-plugins.org/)): `validate` and `repair` also check the `mcp.json` rules the schema cannot express (one-token `command`, bare or `./`; paths that stay in their root; absolute URLs without user information or fragment, https outside loopback hosts; valid HTTP header fields with unique names; no credentials in `headers` or `env`; `sse` reported as optional), extension namespaces (a non-object value is fatal, non-reverse-domain keys warn), `skills`/`mcp.json` of the wrong kind and files resolving outside the plugin root (stdio `command` and `cwd` included), and skills against the Agent Skills specification (name format; in portable plugins, only the Agent Skills fields and their types). `repair --apply` generates `mcp.json` for a portable plugin whose MCP servers are only in `.mcp.json`, and `validate` reports an `mcp.json` that drifted from `.mcp.json`. The `.mcp.json` → `mcp.json` conversion refuses whatever would produce an invalid or unsafe file, and accepts every IPv4 loopback address. A custom `skills` path makes a plugin non-portable. agmk implements the published Agent Plugins 1.0.0 only: another `$schema` version is reported, and `repair` realigns an `mcp.json` on 1.0.0 only when its content is valid 1.0.0 (nothing from the 1.1.0 working draft is generated).
- **CI install check**: a new job creates a marketplace with agmk and installs it with the real Claude Code, GitHub Copilot and OpenAI Codex CLIs (pinned versions on pushes and pull requests, latest versions weekly); for Cursor, VS Code, Kiro and Antigravity it validates the Cursor registry, the portable plugins against the schemas published on agent-plugins.org (which must match the embedded copies) and the skills with the Agent Skills reference validator.
- New runtime dependencies: `ajv` and `yaml`.
- Documentation: new pages for [`agmk repair`](docs/commands/repair.md), [`agmk.json`](docs/reference/agmk-json.md), [portable plugins](docs/guides/portable-plugins.md) and [upgrading with `agmk repair`](docs/guides/upgrade-with-repair.md); the agent tables (README, `docs/reference/target-agents.md`, `docs/getting-started/concepts.md`) follow the new tiers.

### Changed
- **`agmk build` now builds from the catalog, not from the folders on disk** (B7). The Codex registry lists every catalog entry in catalog order — remote `github` sources are converted to `url` sources Codex supports, `url`/`git-subdir`/`npm` are kept — so Codex, which reads `.agents/plugins/marketplace.json` first, no longer loses the remote plugins. The Cursor registry lists the local plugins and names, on every build, each remote entry it leaves out. A plugin folder that is not in the catalog is no longer built (`sync` adds it).
- **Filtered manifest mirrors** (B9, B14). `.cursor-plugin/plugin.json` and `.codex-plugin/plugin.json` keep only the fields each client knows (no more `userConfig`, `lspServers`, `channels`…). The Cursor mirror points at `.mcp.json` when the plugin has no `mcp.json`; the Codex mirror points at `skills/` and `.mcp.json`. Plugins with an Agent Plugins root `plugin.json` get no Codex mirror (an existing one is kept and reported as no longer needed).
- **Hooks and Cursor** (B10): a plugin with Claude-format hooks is reported on every Cursor build (different events and structure; not translated).
- `init` no longer says that artifact generation is not implemented: it lists the targets `agmk build` generates a registry for.
- **Migration:** after upgrading, `agmk build --check` reports the registries built by 0.10 as stale (remote entries added, mirror fields filtered). This is expected: run `agmk build` (or `agmk repair --apply`) and commit the result.
- `init` writes the marketplace description at the root of the catalog (`description`, where Claude Code reads it) and no longer writes `metadata.targets`; `metadata.description` is still read as a fallback.
- `sync` no longer sorts the catalog: the existing order is kept (Codex and Copilot display it as is) and new plugins are appended at the end.
- `sync`, `build` and `bump` only write the files whose content changes.

### Fixed
- **B11 — One invalid `plugin.json` crashed `sync`, `build` and `bump`** with a stack trace. The broken plugin is now reported with its path, line and column, skipped, and the others are processed; the command exits with code 1.
- Invalid JSON in the catalog (or `agmk.json`) is reported in every command with its path, line and column instead of a raw `SyntaxError`.
- **B13 —** an `ssh://user@host:port/…` remote no longer copies the SSH port into the generated https URL.
- **`bump --tag` only commits the files it changed** (manifest, plugin changelog, catalog, README, `AGENTS.md`, regenerated registries) instead of `git add -A`.

## 0.10.1 — 2026-11-22

Hotfix: every file generated by `agmk init` and `agmk add` is now valid and installable, whatever the values typed by the user.

### Fixed
- **B1 — Generated CI called a package that does not exist.** The GitHub Actions and GitLab CI templates ran `npx --yes agmk …`; `agmk` is not on npm (404), so every generated pipeline failed. They now run `npx --yes @agmkit/cli@<exact version> …`, pinned to the version that generated them. GitHub Actions moves to `actions/checkout@v7`, `actions/setup-node@v7` and Node 24.
- **B2 — `metadata.pluginRoot` broke installs in Copilot.** Copilot prefixes `pluginRoot` to every source, so `./plugins/x` became `plugins/plugins/x`. `init` no longer writes it (`./plugins` stays the default). `agmk validate` warns when the key is present and every source starts with `./`.
- **B3 — Invalid JSON when a value contained `"` or `\`.** Plugin manifests were rendered from text templates without escaping; a description such as `X: "q" \` produced five invalid `plugin.json` files and `sync` then crashed after the catalog entry had been added. The built-in manifests are now built as objects and written with `JSON.stringify`. `agmk add` writes every file and reads the manifest back **before** registering the plugin; on failure it removes the new directory and exits with an error.
- **B4 — Invalid YAML frontmatters.** Skill, agent and command descriptions are now written as quoted scalars (`description: "…"`), so `: `, `"`, `\` or `#` no longer break the frontmatter (Claude loaded such a skill without any metadata). The authoring hint that was appended to skill and agent descriptions moved to an HTML comment at the top of the body, so it no longer ships to production.
- **B5 — The hook script was not executable.** The hook template is now `100755` in git, and every scaffolded `*.sh` is `chmod 755` (covers npm tarballs and Windows checkouts that lose the bit). Before, the hook failed with `Permission denied` (exit 126) on every Write/Edit.
- **B6 — `agmk init` overwrote an existing marketplace.** `init` now refuses to run where `.claude-plugin/marketplace.json` exists (exit code 1). The new `--force` option rewrites the catalog header and **keeps its plugin entries**; even then `README.md`, `AGENTS.md`, `examples/team-settings.json`, `.github/workflows/validate.yml` and `.gitlab-ci.yml` are never overwritten (they are skipped and listed), and an existing `.gitignore` only gets its missing lines.
- **B15 — Wrong team-settings block outside GitHub.** For Claude Code a `url` marketplace source is a direct link to a `marketplace.json` file; a repository is a `git` source. Non-GitHub forges (and the no-remote placeholder) now get `{"source": "git", "url": "…"}`.

### Migration (marketplaces created with 0.10.0 or earlier)
- In your CI, replace `npx --yes agmk` with `npx --yes @agmkit/cli@0.10.1`.
- Remove `metadata.pluginRoot` from `.claude-plugin/marketplace.json` if all your sources start with `./` (otherwise Copilot cannot find the plugins).
- On a forge other than GitHub, replace `"source": "url"` with `"source": "git"` in the team-settings block (`examples/team-settings.json`, `.claude/settings.json`, `.github/copilot/settings.json`, README).
- Plugins scaffolded with a description or owner containing `"` or `\` have an invalid `plugin.json` and frontmatter: fix them by hand (`agmk repair` will automate this in 0.11.0).

### Internal
- New end-to-end non-regression test (`src/e2e/generated-output.test.ts`): a marketplace generated with "trap" values and one plugin per built-in template must contain only parseable JSON and strict-YAML frontmatters, and pass `claude plugin validate` on the root and every plugin when the `claude` CLI is installed.
- `vitest.config.ts` restricts tests to `src/**/*.test.ts`. `yaml` added as a dev dependency.

## 0.10.0 — 2026-07-19

### Changed
- **Renamed to `agmk`** (**AG**ent **M**arketplace **K**it) — **breaking**. The npm package is now **`@agmkit/cli`** (published under the `@agmkit` org); the command it installs stays **`agmk`**. Install with `npm install -g @agmkit/cli` or run `npx @agmkit/cli`, then use the `agmk` command. The previous name, `agkit`, was already in wide use by unrelated projects, and the unscoped `agmk` was blocked by the npm registry as too similar to existing packages. Nothing else changed — every command, flag, prompt, and output is identical.
- **Generated-file markers renamed** from `<!-- agkit:plugins:start -->` / `<!-- agkit:plugins:end -->` to `<!-- agmk:plugins:start -->` / `<!-- agmk:plugins:end -->`. These delimit the auto-maintained plugin list in the README table, `AGENTS.md`, and any Markdown that opts in.
- **Brand asset renamed** (`agkit.svg` → `agmk.svg`); website, docs, and the social preview image updated to the new name.

### Migration
- Replace the old CLI: `npm uninstall -g agkit && npm install -g @agmkit/cli` (or just use `npx @agmkit/cli`).
- In a marketplace generated by an earlier version, rename the plugin-list markers in your `README.md` / `AGENTS.md` from `agkit:` to `agmk:`. `sync` matches the new markers only, so until you rename them the region is left untouched and stops refreshing; once renamed, `agmk sync` maintains it again.

## 0.9.0

### Added
- **`agmk init --plugin [template]` scaffolds a standalone plugin** (just `.claude-plugin/plugin.json` + the template content) in a directory, **without** a surrounding marketplace. The folder becomes its own git repo — unless it's already inside one (e.g. dropped into a marketplace's `plugins/`), avoiding a nested repo — so it can be pushed and then referenced from any catalog with `agmk add <owner/repo> <name>`. Template, name, description, and author come from `--plugin <template>` / `--name` / `-d` / `--owner` (prompted otherwise; `-y` defaults to the `skill` template).

### Changed
- **Node.js ≥ 22 is now required** (was ≥ 18). `engines.node` is `>=22.0.0`, the tsup build target is `node22`, TypeScript targets ES2023, and CI runs on Node 22.x/24.x. Node 18/20 are no longer supported.
- **`agmk add` references a remote git repo by default instead of cloning it.** Previously a git spec (`gh:`/`gl:`/URL, and now bare `owner/repo`) was always a *template*: agmk cloned it and vendored the files into `plugins/<name>/`. Now a remote source is registered as the schema's object `source` — `{ "source": "github", "repo": … }`, `{ "source": "url", "url": … }`, or `{ "source": "git-subdir", "url": …, "path": … }` — so the plugin stays in its own repo and the agent fetches it at install time. No files are created; `sync`/`validate` already leave remote sources untouched. Pin the fetch with `--ref <branch|tag>` and `--sha <commit>`.
- **`--vendor` opts back into the old clone-and-scaffold behavior** for a remote template repo (built-in names and local paths are still always scaffolded, unchanged).

### Internal
- **Command-level tests.** Added integration tests for `add` (github/url/git-subdir referencing, `#ref`/`--sha` pinning, built-in scaffolding, `--vendor` clone, duplicate-name guard), `init --plugin` (standalone scaffold, overwrite guard, no nested repo), `sync` (adopt/drift/orphan, remote sources untouched), and `validate` (well-formed vs. duplicate/missing/dangling sources, with the Claude CLI stubbed out). Suite is now 68 tests.

## 0.8.0

### Added
- **Generated documentation is now part of the lifecycle.** Alongside the README plugin table, agmk keeps two more docs in sync from the canonical catalog — no extra command, they refresh on every `add` / `bump` / `sync`:
  - **`AGENTS.md` plugin list** — the root `AGENTS.md` now carries an auto-maintained plugin list between `<!-- agmk:plugins:start -->` / `<!-- agmk:plugins:end -->` markers. Previously `AGENTS.md` was written once at init and drifted as plugins changed; it now stays current like the README table.
  - **Richer README table** — the plugin name links to its `homepage` when set, and a `Keywords` column appears when any plugin declares keywords.
- **Per-plugin `CHANGELOG.md` at `agmk bump`** — bump prepends a dated, newest-on-top entry to `plugins/<name>/CHANGELOG.md`, built from the same conventional-commit analysis that drives the version bump (previously computed only to pick the level, then discarded). `--dry-run` reports it; `--tag` commits it with the release. Falls back to a generic line when there is no git history.

### Fixed
- **Plugin sources are always marketplace-root-relative** (`./plugins/<name>`). When `metadata.pluginRoot` was set, `add`/`sync` registered a bare directory name (e.g. `"my-plugin"`), which the official `claude plugin validate` rejects with `plugins.N.source: Invalid input` — string sources must match `^\./`. Existing bare-name catalogs still resolve (backward compatible); agmk just no longer generates them.

### Internal
- New `src/lib/docs.ts` centralizes the catalog-derived doc renderers (plugin table, `AGENTS.md` list, changelog entry) and the marker replacement, covered by `src/lib/docs.test.ts`.

## 0.7.0

### Notes
- First release published to the public npm registry (name: `agmk`). Versions `0.1.0`–`0.6.0` were internal, pre-publish.

## 0.6.0

### Changed
- **Renamed to `agmk`** (**AG**ent **M**arketplace **K**it; single bin `agmk`). The previous name `souk` was rejected by the npm registry for being too similar to existing packages (`soap`/`socks`/`slug`/`auto`/`expo`). No behavior change — only the package name and CLI command.

## 0.5.0

### Added
- **`agmk build [--target <list>] [--check]`** — generates tier-2 agent artifacts from the Claude catalog (the single source of truth):
  - **Codex** — `.agents/plugins/marketplace.json` (object sources `{ source: "local", path }` + `policy` + `category`, top-level `name`) and per-plugin `plugins/<name>/.codex-plugin/plugin.json`. Format verified against the official OpenAI docs (developers.openai.com/codex/plugins/build).
  - **Cursor** — `.cursor-plugin/marketplace.json` (string sources, Claude-shaped) and per-plugin `plugins/<name>/.cursor-plugin/plugin.json`.
  - Per-plugin manifests are verbatim copies of the Claude manifest (no extra keys — those targets are strict).
  - `--check` verifies the generated files are up to date and exits non-zero on drift (CI). Default targets are the tier-2 entries in `metadata.targets`; `--target` overrides.
- **Freshness kept automatically**: `sync` (and therefore `add` and `bump`, which call it) refresh any tier-2 registry that already exists, so a built target never drifts as plugins change. Generation is opt-in (run `agmk build` once); after that it stays fresh.
- Generated CI (GitHub Actions / GitLab CI) now runs `agmk build --check` after `agmk validate`.

### Notes
- Tier-2 targets are **in-place marketplaces** (Codex, Cursor): they reuse the shared `plugins/` content via a committed registry, so agmk generates declarative registries + manifest mirrors — not transformed content trees. Tier-3 agents (Gemini/Antigravity, OpenCode, Kiro), which need per-plugin content transforms, remain out of scope.

## 0.4.0

### Added
- **`agmk init --agents <list>`** — choose the target coding agents at init time (interactive multiselect, or comma-separated flag). Adapters are tiered by structural cost:
  - **Tier 1 (native)** — Claude Code, GitHub Copilot: fully wired. The `.claude-plugin/marketplace.json` is consumed as-is; init emits the right team-settings path per agent (`.claude/settings.json`, `.github/copilot/settings.json`) and a per-agent install section.
  - **Tier 2 (light registry)** — Codex, Cursor: recorded in `metadata.targets`, documented, but artifact generation deferred to a planned `agmk build`.
  - **Tier 3 (transform)** — Gemini/Antigravity, OpenCode, Kiro: recorded and documented; heavy per-plugin transforms are out of scope for init (that is aipm/build territory).
- **`AgentAdapter` architecture** (`src/lib/agents.ts`): a single seam that composes README install sections, team-setup sections, and the target list. Adding an agent is one entry.
- **`metadata.targets`** written to the catalog, recording the intended agents.
- **Root `AGENTS.md`** emitted at init — read natively by most agents (Claude Code, Codex, Cursor, Gemini, Copilot, OpenCode, …) for repo context.
- `agmk validate` notes (info, non-failing) when `metadata.targets` includes tier 2/3 agents that need generation.

### Notes
- agmk still does **not** generate per-target artifacts (Tier 2/3). It records intent and documents the install path; a dedicated `agmk build --target <agent>` is the planned home for generation, because those registries must be kept fresh by every lifecycle command — a build concern, not an init one.
- Gemini CLI is being retired (2026-06-18) for personal accounts in favour of Antigravity CLI; the Gemini adapter carries that caveat.

## 0.3.0

### Changed
- **Renamed to `souk`** (single bin `souk`). Repositioned as a lifecycle manager for plugin marketplaces targeting **both Claude Code and GitHub Copilot** — both agents read the `.claude-plugin/marketplace.json` format natively (Copilot CLI and Copilot in VS Code look for `marketplace.json` under `.claude-plugin/`), so one repo installs on both with no generation step.
- `init` now scaffolds a README with install instructions for **both** agents (`/plugin marketplace add …` for Claude Code, `copilot plugin marketplace add …` for Copilot CLI) and documents the two team-settings paths (`.claude/settings.json` and `.github/copilot/settings.json`, same `extraKnownMarketplaces` block).
- Added a **Scope** section making explicit that agmk does not generate per-target artifacts for non-native agents (Cursor, Codex, Gemini, OpenCode, Kiro); that remains a build/transform concern for tools like `aipm`.

## 0.2.0

### Added
- **`hook` template**: `hooks/hooks.json` in the officially documented format (outer `"hooks"` wrapper), with an executable `scripts/<name>.sh` (exec bit preserved) reading the event JSON on stdin and using exit code 2 to block with feedback.
- **`mcp` template**: `.mcp.json` plus a zero-dependency Node stdio MCP server (`servers/<name>.mjs`) implementing initialize / tools/list / tools/call — works out of the box, migrate to `@modelcontextprotocol/sdk` when it grows.
- **Remote and local templates** in `agmk add`, forge-agnostic:
  - `gh:owner/repo[/subdir][#ref]` and `gl:owner/repo[/subdir][#ref]` shorthands
  - any git URL (`https`, `ssh`, `scp-style`, `file`) with `//subdir` and `#ref`
  - local directories (`./dir`, `/abs/dir`, `path:dir`)
  Templates are materialized via `git clone --depth 1`; `.tpl` files are rendered with `{{pluginName}}`, `{{pluginTitle}}`, `{{description}}`, `{{authorName}}`; a plain `plugin.json` is adopted with its `name` forced to the chosen plugin name.
- **`agmk bump [plugin] [level]`**: semver bump driven by conventional commits scoped to the plugin directory since its last `<plugin>@x.y.z` release tag (`feat` → minor, `BREAKING CHANGE`/`!` → major, otherwise patch). Supports explicit `major|minor|patch`, `--dry-run`, and `--tag` (commit + release tag). Always propagates to `marketplace.json` and the README table via sync.
- **`agmk validate --strict`**: passes `--strict` to the official `claude plugin validate` to treat warnings as errors in CI.

### Fixed
- Executable permissions are now preserved when copying/rendering template files.

## 0.1.0

Initial release: `init` (git-first, multi-forge, CI GitHub/GitLab, team `extraKnownMarketplaces` snippet), `add` (skill/command/agent), `sync`, `validate`, `list`.
