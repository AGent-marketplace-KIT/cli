# pieges

Fait X: "quoted" et \ backslash

This repository is a plugin marketplace managed with [agmk](https://www.npmjs.com/package/@agmkit/cli).
The catalog lives in `.claude-plugin/marketplace.json`; each plugin lives under `plugins/<name>/`.

Target agents: Claude Code, GitHub Copilot CLI.

## Plugins

<!-- agmk:plugins:start -->
_No plugins yet._
<!-- agmk:plugins:end -->

## For agents working in this repo

- Plugins are self-contained under `plugins/<name>/` with a `.claude-plugin/plugin.json` manifest and `skills/`, `commands/`, `agents/`, `hooks/` as needed.
- After changing a plugin, run `agmk sync` to reconcile the catalog and `agmk validate` before committing.
- Version a plugin with `agmk bump <plugin>` (conventional-commit aware).
