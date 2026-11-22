---
description: Detect and fix the known problems of a marketplace with deterministic rules.
---

# agmk repair

Detect and fix known problems of a marketplace — first of all what agmk ≤ 0.10.0
generated wrong — with **deterministic rules**: no network, no LLM, the same
input always gives the same output, and a second run changes nothing.

```bash
agmk repair [options]
```

## Options

| Command | Effect | Exit code |
| :--- | :--- | :--- |
| `agmk repair` | Diagnosis and plan of the corrections; nothing is written. | 0 if there is nothing to report, 1 otherwise |
| `agmk repair --apply` | Writes the safe corrections, then runs the detection again. | 0 if nothing remains, 1 if problems remain, 2 if a safe correction did not hold (a bug: please report it) |
| `agmk repair --check` | CI mode: everything [`agmk validate`](validate.md) checks, including `claude plugin validate`. Writes nothing. | 1 on errors, 0 otherwise |

| Option | Description |
| :--- | :--- |
| `--json` | Machine-readable report (see below). |
| `--only R04,R06` / `--skip R14` | Restrict the rules. |
| `--unsafe` | Also apply the corrections marked *to confirm* (R09, R11). |
| `--spec 1.0.0` | Enable R14: generate the Agent Plugins files of portable plugins. |
| `--force` | Allow `--apply` on a git tree with uncommitted changes, or outside a git repository. |

## Rules, in execution order

Each rule sees the corrections of the previous ones.

| # | Rule | Detects | Correction | Type |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **R01** Unreadable catalog | `.claude-plugin/marketplace.json` (or `agmk.json`) does not parse | None: path, line and column are reported; the rules that read the catalog are skipped | none |
| 2 | **R10** Source path | String source as a bare name (resolved under the plugin root), with `\` or a trailing `/` | Normalized to a `./` POSIX path. A path that leaves the repository, or a bare name whose directory is missing, is reported | safe |
| 3 | **R02** `pluginRoot` | `metadata.pluginRoot` while no source is a bare name any more | Key removed; a value other than `./plugins` moves to `agmk.json` | safe |
| 4 | **R03** `targets` | `metadata.targets` | Moved to `agmk.json` (merged; `agmk.json` wins) | safe |
| 5 | **R04** Invalid manifest | `.claude-plugin/plugin.json` does not parse | Rewritten with `JSON.stringify` **only** if it has exactly the shape of the 0.10.0 template; otherwise reported | safe / none |
| 6 | **R05** YAML frontmatter | Skill, agent or command frontmatter rejected by a strict YAML parser | Only the `key: value` lines that fail on their own are rewritten (value quoted with `JSON.stringify`). Lists, block scalars or nested keys: reported | safe / none |
| 7 | **R06** Hook not executable | A script that `hooks/hooks.json` runs directly (`${CLAUDE_PLUGIN_ROOT}/…` at the start of the command) lacks the executable bit, on disk or in the git index. Commands run through an interpreter (`bash …`) are ignored | `chmod 755`, plus `git update-index --chmod=+x` for a tracked file | safe |
| 8 | **R07** Broken CI | `npx agmk` / `npx --yes agmk` in `.github/workflows/*.yml` or `.gitlab-ci.yml` | Replaced by `npx --yes @agmkit/cli@<running version>`. The former package name is only reported | safe |
| 9 | **R08** Catalog drift | The logic of `agmk sync`: version, description, author, keywords, homepage; plugin missing from the catalog; plugin lists of README.md / AGENTS.md | Entries updated, missing plugins appended at the end — never reordered — and the marked lists refreshed | safe |
| 10 | **R09** Orphan entry | A local source points to a missing directory | With `--unsafe`: entry removed and `renames: { "<name>": null }` added | unsafe |
| 11 | **R11** Skill frontmatter | [Agent Skills](https://agentskills.io/specification): `name` ≠ directory name or outside 1–64 lowercase letters, digits and single hyphens; `description` missing or longer than 1 024 characters; no frontmatter; in a portable plugin, fields other than `name`, `description`, `license`, `allowed-tools`, `metadata`, `compatibility`, or of the wrong type | With `--unsafe`: `name` aligned on the directory when the directory name is valid (this changes the invocation name). The rest: reported | unsafe / none |
| 12 | **R13** Root manifest | Root `plugin.json` without `$schema` or invalid against the embedded schema; `mcp.json` of another version; a portable plugin whose MCP servers are only in `.mcp.json`; `skills`/`mcp.json` of the wrong kind; files resolving outside the plugin root (stdio `command` and `cwd` included); extension namespaces; `mcp.json` rules beyond the schema (commands, paths, URLs, headers, secrets, `sse`); `mcp.json` out of step with `.mcp.json` | `$schema` 1.0.0 added when the rest is valid and the plugin is portable; re-synchronized from `.claude-plugin/plugin.json`; `mcp.json` version aligned on 1.0.0 when its content is valid 1.0.0; `mcp.json` generated from `.mcp.json` when the conversion is safe. Other problems: reported | safe / none |
| 13 | **R14** Portable plugin without standard | A portable plugin (see [Portable plugins](../guides/portable-plugins.md)) without root `plugin.json` | With `--spec 1.0.0`: `plugin.json` and `mcp.json` generated. If the MCP conversion needs a guess (user environment variable, shell command, non-https URL…), nothing is generated and the reason is reported | opt-in |
| 14 | **R17** Team settings | `"source": "url"` for a git repository (URL ending in `.git`, containing `/_git/`, or a github.com / gitlab.com repository) in `examples/team-settings.json`, `.claude/settings.json`, `.github/copilot/settings.json` and the README block | `"source": "git"`, URL unchanged | safe |
| 15 | **R15** Refused values | `owner.email` Copilot rejects, reserved marketplace name or variant, name longer than 64 characters; invalid `author.email` (warning) | None: reported with the value | none |
| 16 | **R16** Doc markers | README.md or AGENTS.md without the `agmk:plugins` markers | None: a hand-written file is never edited | none |
| 17 | **R12** Generated registries | `.agents/plugins/…` or `.cursor-plugin/…` differ from what `agmk build` would write (targets already built) | Regenerated. Always last: it depends on R02, R03, R08, R13 and R14 | safe |

## Guarantees (`--apply`)

1. **A modified git tree is refused** (`git status --porcelain` not empty)
   unless `--force`, so the repair can be reviewed as a diff. **Outside git**,
   `--force` is required and every file about to change is first copied to
   `.agmk/backup/<timestamp>/`; `.agmk/` is added to `.gitignore`.
2. The context is loaded once and the rules run in the order above; corrections
   are staged in memory, so each rule sees the previous ones.
3. A file is written **once**, and only if its content actually changes. JSON
   keeps its indentation (2 spaces by default), its key order and a final
   newline. Writes are atomic (temporary file in the same directory, then
   rename).
4. After writing, every detection runs again. If a safe rule still reports what
   it was meant to fix, the command exits with code 2 and names the rule.
5. Summary: `n fixed, m to handle by hand`, then `git diff --stat` in a git
   repository.

## JSON report

```json
{
  "version": 1,
  "findings": [
    {
      "rule": "R04",
      "severity": "error",
      "file": "plugins/x/.claude-plugin/plugin.json",
      "message": "…",
      "fixable": "safe",
      "action": "fixed",
      "before": "…",
      "after": "…"
    }
  ],
  "summary": { "fixed": 1, "remaining": 0 }
}
```

`severity` is `error` or `warn`; `fixable` is `safe`, `unsafe` or `none`;
`action` is `fixed`, `planned` (would be fixed by `--apply`), `skipped` (needs
`--unsafe`) or `manual`. `before` and `after` are present when meaningful.

## Examples

```bash
agmk repair                       # what is wrong, and what --apply would do
agmk repair --apply               # fix the safe problems, then re-check
agmk repair --apply --unsafe      # also remove orphan entries, rename skills
agmk repair --apply --spec 1.0.0  # also make portable plugins Agent Plugins plugins
agmk repair --check               # CI gate (the generated workflows run it)
agmk repair --only R07 --apply    # just fix the CI files
agmk repair --json > report.json
```

## See also

* Guide: [Upgrade a marketplace with agmk repair](../guides/upgrade-with-repair.md)
* [`agmk validate`](validate.md) · [`agmk.json`](../reference/agmk-json.md)
