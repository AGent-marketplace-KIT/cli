---
description: >-
  Scaffold and manage plugin marketplaces for Claude Code, GitHub Copilot,
  OpenAI Codex and Cursor, with portable Agent Plugins for VS Code, Kiro and
  Antigravity — distributed through any Git host.
---

# Introduction

<figure><img src=".gitbook/assets/agmk.svg" alt="agmk — the isometric monolith logo" width="150"><figcaption></figcaption></figure>

**agmk** — *AGent Marketplace Kit* — is a command-line tool that scaffolds and
maintains **plugin marketplaces** for AI coding agents. You keep **one canonical
catalog**, agmk derives everything else from it, and you distribute the whole
thing with a plain `git push` to **any** forge — GitHub, GitLab, Bitbucket,
Gitea, or a self-hosted server.

[![npm version](https://img.shields.io/npm/v/@agmkit/cli?color=6366f1&logo=npm&logoColor=white&label=agmk)](https://www.npmjs.com/package/@agmkit/cli)
[![npm downloads](https://img.shields.io/npm/dm/@agmkit/cli?color=a855f7&logo=npm&logoColor=white)](https://www.npmjs.com/package/@agmkit/cli)
[![Node.js](https://img.shields.io/node/v/@agmkit/cli?color=339933&logo=node.js&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-ec4899.svg)](https://github.com/AGent-marketplace-KIT/cli/blob/main/LICENSE)

🌐 **Website:** [agent-marketplace-kit.github.io](https://agent-marketplace-kit.github.io/) ·
🐙 **Source:** [github.com/AGent-marketplace-KIT/cli](https://github.com/AGent-marketplace-KIT/cli)

Think of it as **`ng` for Angular, but for agent plugin marketplaces**: `init`
gives you a push-ready repository, and `add` / `build` / `sync` / `bump` /
`validate` / `repair` cover the whole life of the project afterwards.

> agmk is an unofficial community tool, not affiliated with Anthropic, GitHub,
> OpenAI, or Cursor.

## What it does

* 🧩 **Multi-agent** — one repository serves Claude Code, GitHub Copilot and
  OpenAI Codex natively, Cursor through a generated registry, and VS Code, Kiro
  and Antigravity through [portable plugins](guides/portable-plugins.md).
* 🌐 **Forge-agnostic** — distribute via any Git host with a plain `git push`.
* 📁 **One source of truth** — a single `.claude-plugin/marketplace.json`;
  generated registries derive from it and never drift.
* 🔁 **Full lifecycle** — `init`, `add`, `build`, `sync`, `bump`, `validate`,
  `repair`, `list`.
* 🩺 **Self-repairing** — [`agmk repair`](commands/repair.md) fixes known
  problems with deterministic rules, including what agmk ≤ 0.10 generated wrong.
* 🔗 **Reference, vendor, or scaffold** — catalog a remote plugin *by reference*
  (no clone), *vendor* a template into your repo, or *scaffold* from a built-in
  template.
* ✅ **CI-ready** — generated GitHub Actions / GitLab CI, pinned to the exact
  agmk version, with `repair --check` + `build --check` gates.

## How the pieces fit

```
agmk init · add · bump · sync
        │
        ▼
.claude-plugin/marketplace.json   ← the canonical catalog
      + plugins/<name>/
        │
        ├─ read as is ─────────────►  Claude Code · Copilot · Codex   (native)
        │
        ├─ agmk build ────────────►  Cursor                          (generated registry)
        │
        └─ root plugin.json ──────►  VS Code · Kiro · Antigravity    (portable plugins)
                                          │
                                          ▼
                                    git push → any forge → consumers install
```

* **Native agents** (Claude Code, GitHub Copilot, OpenAI Codex) read the catalog
  directly — push the repo and it installs.
* **Generated-registry agents** (Cursor, and Codex for `github` sources) install
  from their own committed registry, which `agmk build` derives from the same
  catalog.
* **Agent Plugins clients** (VS Code, Kiro, Antigravity) install portable
  plugins — see [Portable plugins](guides/portable-plugins.md).

## Where to go next

| I want to… | Start here |
| :--- | :--- |
| Install the CLI | [Installation](getting-started/installation.md) |
| Ship my first marketplace in four steps | [Quick start](getting-started/quickstart.md) |
| Understand the catalog, plugins, and agent tiers | [Core concepts](getting-started/concepts.md) |
| Follow a task end-to-end | [Guides](guides/create-a-marketplace.md) |
| Look up a command's flags | [Command reference](commands/README.md) |
| See the palette, logo, and terminal theme | [Brand & design](reference/brand.md) |

Every guide is a runnable, copy-paste walkthrough. Start with
**[Create a marketplace](guides/create-a-marketplace.md)** and follow the guides
in order for the complete "create → add plugins → publish → update" loop.
