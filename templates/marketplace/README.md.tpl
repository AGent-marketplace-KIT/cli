# {{marketplaceName}}

{{description}}

A [plugin marketplace](https://code.claude.com/docs/en/plugin-marketplaces): a Git repository whose `.claude-plugin/marketplace.json` catalog is consumed by AI coding agents. Works from any Git host.

## Install

{{installSections}}

## Team setup (automatic installation)

{{teamSections}}

## Available plugins

<!-- agmk:plugins:start -->
_No plugins yet. Add one with `agmk add <template> <name>`._
<!-- agmk:plugins:end -->

## Development

This marketplace is managed with [agmk](https://www.npmjs.com/package/@agmkit/cli):

```bash
agmk add skill my-skill      # scaffold a new plugin from a template
agmk sync                    # reconcile marketplace.json with plugins/
agmk validate                # check the catalog before pushing
agmk repair                  # diagnose known problems; --apply fixes the safe ones
agmk bump my-skill --tag     # version a plugin from conventional commits
```

The catalog lives in `.claude-plugin/marketplace.json`; each plugin lives in `plugins/<name>/` with its own `.claude-plugin/plugin.json` manifest. agmk's own settings (plugin root, target agents) live in `agmk.json`.
