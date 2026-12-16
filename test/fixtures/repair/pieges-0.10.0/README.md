# pieges

Fait X: "quoted" et \ backslash

A [plugin marketplace](https://code.claude.com/docs/en/plugin-marketplaces): a Git repository whose `.claude-plugin/marketplace.json` catalog is consumed by AI coding agents. Works from any Git host.

## Install

**Claude Code**

```
/plugin marketplace add https://gitlab.example.com/team/pieges.git
/plugin install <plugin-name>@pieges
```

**GitHub Copilot CLI**

```
copilot plugin marketplace add https://gitlab.example.com/team/pieges.git
copilot plugin install <plugin-name>@pieges
```

> Copilot CLI and Copilot in VS Code read marketplace.json under .claude-plugin/ natively.

## Team setup (automatic installation)

Register the marketplace so teammates get it automatically when they trust the repository.

- **Claude Code** — `.claude/settings.json`
- **GitHub Copilot CLI** — `.github/copilot/settings.json`

Each accepts the same `extraKnownMarketplaces` block:

```json
{
  "extraKnownMarketplaces": {
    "pieges": {
      "source": {
        "source": "url",
        "url": "https://gitlab.example.com/team/pieges.git"
      }
    }
  }
}
```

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
agmk bump my-skill --tag     # version a plugin from conventional commits
```

The catalog lives in `.claude-plugin/marketplace.json`; each plugin lives in `plugins/<name>/` with its own `.claude-plugin/plugin.json` manifest. Target agents are recorded in `metadata.targets`.
