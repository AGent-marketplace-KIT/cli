---
description: agmk's own settings — plugin root and target agents — outside the catalog.
---

# agmk.json

`agmk.json`, at the marketplace root, holds the settings that only agmk uses.
They used to live in the catalog (`metadata.pluginRoot`, `metadata.targets`),
but the catalog is read and validated by every client: `claude plugin validate
--strict` rejects `metadata.targets` as an unknown field, and Copilot prefixes
`metadata.pluginRoot` to every plugin source.

```json
{
  "pluginRoot": "./plugins",
  "targets": ["claude-code", "copilot"]
}
```

`agmk init` writes it.

## Fields

| Field | Type | Default | Notes |
| :--- | :--- | :--- | :--- |
| `pluginRoot` | string | `./plugins` | Where local plugins live, relative to the marketplace root. `add` scaffolds there, `sync` scans it, and bare-name sources resolve under it. |
| `targets` | string[] | `["claude-code", "copilot"]` | Target agent ids (see [Target agents](target-agents.md)). Drives which registries `agmk build` generates by default and what `validate` reports. |

Other keys are kept as they are when agmk updates the file.

## Where each setting is read

For each key, agmk reads, in this order:

1. `agmk.json`;
2. the legacy location in `.claude-plugin/marketplace.json` —
   `metadata.pluginRoot` / `metadata.targets`, as written by agmk ≤ 0.10;
3. the default.

agmk only ever **writes** `agmk.json`. A marketplace created with agmk 0.10
keeps working without any change.

## Migrating from 0.10

`agmk validate` points at the legacy keys. `agmk repair --apply` moves them:

* **R03** moves `metadata.targets` to `agmk.json` (when `agmk.json` already has
  `targets`, it wins and the catalog key is just removed);
* **R02** removes `metadata.pluginRoot` once no source relies on it (after
  **R10** has turned bare-name sources into `./` paths); a value other than
  `./plugins` moves to `agmk.json`.

```bash
npx @agmkit/cli@latest repair --apply
git diff
```

See [`agmk repair`](../commands/repair.md).
