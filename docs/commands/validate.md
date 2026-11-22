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
  Copilot prefixes it to every source and then cannot find the plugins.

Official validation (when `claude` is on the `PATH`):

* runs `claude plugin validate` and folds its findings in; `--strict` is
  forwarded.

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
