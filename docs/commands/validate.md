---
description: Validate the catalog — local checks plus the official validator.
---

# agmk validate

Validate the marketplace catalog. Runs agmk's local checks and, when the Claude
Code CLI is installed, delegates to the official `claude plugin validate`.

```bash
agmk validate [options]
```

## Options

| Option | Description |
| :--- | :--- |
| `--strict` | Treat warnings as errors in the official validator (forwarded to `claude plugin validate --strict`). |

## What it checks

Local checks (always run):

* `marketplace.json` is present and valid JSON;
* marketplace and plugin **names are kebab-case**;
* the name is not one of the [reserved marketplace names](../guides/create-a-marketplace.md#reserved-names);
* every plugin **source resolves** (local sources point at an existing directory;
  remote sources are well-formed);
* each local plugin has a `.claude-plugin/plugin.json` **manifest**;
* the catalog **version matches** the manifest (no drift);
* warns when `metadata.pluginRoot` is set while every source starts with `./`:
  Copilot prefixes it to every source and then cannot find the plugins;
* `owner.email` follows the rule Copilot applies (error), each plugin's
  `author.email` too (warning); names are at most 64 characters and not
  reserved (including variants such as `claude.code.plugins`).

Per local plugin, offline (no network: the Agent Plugins schemas are embedded).
These are the detections of the [`agmk repair`](repair.md) rules, which also
name the command that fixes each problem:

* a root `plugin.json` with an Agent Plugins `$schema` is validated against the
  1.0.0 schema — an unsupported version or a violation is an error; an unknown
  top-level field or a non-object `extensions` is a warning, a non-object value
  under an extension namespace an error, and a namespace that is not
  reverse-domain (`com.example.client`) a warning; a root `plugin.json`
  **without** `$schema` is a warning (Copilot and VS Code read it as a legacy
  Copilot manifest);
* a non-portable plugin (commands, agents, hooks, a custom `skills` path…) with
  an Agent Plugins root manifest is a warning: Copilot would not load those
  components;
* `skills` must be a directory and `mcp.json` a file, and the packaged files
  — including a stdio server's `./` `command` and `cwd` — must not resolve
  outside the plugin root (symbolic links);
* `mcp.json` is validated against the 1.0.0 schema, must target the same
  version as `plugin.json` (realigned by `repair` only when its content is
  valid 1.0.0), and follows the rules the schema cannot express:
  `command` is one token, a bare executable or a `./` path; no path leaves its
  root; remote URLs are absolute, without user information or fragment, and
  https unless the host is a loopback; headers are valid HTTP header fields
  with unique names; no credentials
  in `headers` (error) or `env` (warning); `sse` is reported as optional
  (Codex and Antigravity do not support it);
* a portable plugin whose MCP servers are only in `.mcp.json` (which Agent
  Plugins clients do not read), or whose `mcp.json` no longer matches
  `.mcp.json`, is reported;
* the frontmatters of `skills/*/SKILL.md`, `agents/*.md` and `commands/*.md`
  must parse as strict YAML;
* skills follow the [Agent Skills](https://agentskills.io/specification)
  specification: `name` is 1–64 lowercase letters, digits and single hyphens
  and matches its directory, `description` is present and at most 1 024
  characters; in a portable plugin, only the Agent Skills fields are allowed
  (`name`, `description`, `license`, `allowed-tools`, `metadata`,
  `compatibility`), with their types — Agent Plugins clients skip a skill that
  does not conform;
* scripts that `hooks/hooks.json` runs directly
  (`${CLAUDE_PLUGIN_ROOT}/…` at the start of the command) must be executable, on
  disk and in the git index.

Official validation (when `claude` is on the `PATH`):

* runs `claude plugin validate` on the marketplace, then on each local plugin
  (the only way to get Claude Code's frontmatter checks), and folds the findings
  in; `--strict` is forwarded.

## Output & exit code

Prints each warning and error. On any error it prints a summary and exits
**non-zero** — so `agmk validate` is a drop-in CI gate. On success it confirms
the catalog is valid, noting `[local checks only]` if the official validator was
not available.

## Examples

```bash
agmk validate            # local checks + claude plugin validate if installed
agmk validate --strict   # warnings become errors in the official validator
```

## See also

* [`agmk sync`](sync.md) · [`agmk build --check`](build.md)
* Guide: [Publish to GitHub or GitLab](../guides/publish-to-github-or-gitlab.md#3-validate-then-build-if-needed)
