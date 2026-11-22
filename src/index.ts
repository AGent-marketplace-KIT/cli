import { readFileSync } from "node:fs";
import * as p from "@clack/prompts";
import { Command } from "commander";
import { addPlugin } from "./commands/add.js";
import { buildCommand } from "./commands/build.js";
import { bumpCommand } from "./commands/bump.js";
import { initCommand } from "./commands/init.js";
import { listCommand } from "./commands/list.js";
import { repairCommand } from "./commands/repair.js";
import { syncCommand } from "./commands/sync.js";
import { validateCommand } from "./commands/validate.js";
import { UserError } from "./lib/fsutils.js";
import { logo } from "./lib/theme.js";

const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

const program = new Command();

program
  .name("agmk")
  .description(
    "Scaffold, manage and repair plugin marketplaces for AI coding agents (Claude Code, GitHub Copilot, OpenAI Codex, Cursor, and Agent Plugins clients), distributed via any Git host.",
  )
  .version(version)
  // Brand the top of `--help` / bare invocation with the monolith logo.
  .addHelpText("beforeAll", `\n${logo()}`);

program
  .command("init")
  .argument("[dir]", "target directory (default: current directory)")
  .description(
    "Scaffold a new plugin marketplace (git-first), or a standalone plugin with --plugin",
  )
  .option(
    "-n, --name <name>",
    "marketplace (or plugin, with --plugin) name (kebab-case)",
  )
  .option("-o, --owner <owner>", "owner / plugin author name")
  .option("-e, --email <email>", "owner email")
  .option(
    "-d, --description <text>",
    "marketplace (or plugin, with --plugin) description",
  )
  .option("-r, --repo <url>", "git remote URL (any forge)")
  .option("--ci <ci>", "CI workflow: github | gitlab | none")
  .option(
    "--agents <list>",
    "comma-separated target agents: claude-code, copilot, codex, cursor, vscode, kiro, antigravity, opencode, windsurf",
  )
  .option(
    "--plugin [template]",
    "scaffold a standalone plugin (skill|command|agent|hook|mcp, or a template spec) in [dir] instead of a marketplace",
  )
  .option("-y, --yes", "non-interactive, accept defaults")
  .option(
    "--no-portable",
    "with --plugin skill|mcp: do not write the Agent Plugins root plugin.json",
  )
  .option(
    "--force",
    "re-run init over an existing marketplace (keeps plugin entries; never overwrites README.md, AGENTS.md, CI or other existing files)",
  )
  .action(async (dir, opts) => {
    await initCommand(dir, opts);
  });

program
  .command("add")
  .argument(
    "[template]",
    "built-in template name, local path, or remote git source (owner/repo, gh:/gl: shorthand, git URL). Remote sources are referenced, not cloned (see --vendor).",
  )
  .argument("[name]", "plugin name (kebab-case)")
  .description(
    "Register a plugin in the catalog: reference a remote git repo, or scaffold from a built-in/local template",
  )
  .option("-d, --description <text>", "one-line plugin description")
  .option(
    "--vendor",
    "clone the remote repo and scaffold from its files into the marketplace, instead of referencing it",
  )
  .option("--ref <ref>", "branch or tag to pin a referenced remote source to")
  .option(
    "--sha <sha>",
    "commit hash (40 hex) to pin a referenced remote source to",
  )
  .option(
    "--no-portable",
    "for the skill and mcp templates: do not write the Agent Plugins root plugin.json (and mcp.json)",
  )
  .action(async (template, name, opts) => {
    await addPlugin(process.cwd(), template, name, {
      description: opts.description,
      interactive: opts.description === undefined,
      vendor: opts.vendor,
      ref: opts.ref,
      sha: opts.sha,
      portable: opts.portable,
    });
  });

program
  .command("sync")
  .description("Reconcile marketplace.json and README with the plugins on disk")
  .action(async () => {
    await syncCommand(process.cwd());
  });

program
  .command("validate")
  .description(
    "Validate the catalog (local checks + `claude plugin validate` if available)",
  )
  .option("--strict", "treat warnings as errors in the official validator")
  .action(async (opts) => {
    await validateCommand(process.cwd(), { strict: opts.strict });
  });

program
  .command("repair")
  .description(
    "Detect and fix known marketplace problems with deterministic rules (no network)",
  )
  .option("--apply", "write the safe corrections, then re-run the detection")
  .option(
    "--check",
    "CI mode: full detection, including `claude plugin validate`; writes nothing",
  )
  .option("--json", "machine-readable report")
  .option("--only <rules>", "comma-separated rule ids to run (e.g. R04,R06)")
  .option("--skip <rules>", "comma-separated rule ids to skip (e.g. R14)")
  .option("--unsafe", "also apply the corrections to confirm (R09, R11)")
  .option(
    "--spec <version>",
    "generate Agent Plugins manifests for portable plugins (R14); 1.0.0",
  )
  .option(
    "--force",
    "allow --apply on a modified git tree, or outside git (changed files are backed up to .agmk/backup/)",
  )
  .action(async (opts) => {
    await repairCommand(process.cwd(), opts);
  });

program
  .command("bump")
  .argument("[plugin]", "plugin name (prompted if omitted)")
  .argument(
    "[level]",
    "major | minor | patch | auto (default: auto, from conventional commits)",
  )
  .description(
    "Bump a plugin version (conventional-commit aware) and sync the catalog",
  )
  .option(
    "-t, --tag",
    "commit the bump and create a release tag <plugin>@<version>",
  )
  .option("--dry-run", "show what would change without writing")
  .action(async (plugin, level, opts) => {
    await bumpCommand(process.cwd(), plugin, level, {
      tag: opts.tag,
      dryRun: opts.dryRun,
    });
  });

program
  .command("build")
  .description(
    "Generate the registries of agents that need one (codex, cursor) from the catalog",
  )
  .option(
    "--target <list>",
    "comma-separated targets to build: codex, cursor (default: those listed in agmk.json)",
  )
  .option(
    "--check",
    "verify generated artifacts are up to date (CI); non-zero exit on drift",
  )
  .action(async (opts) => {
    await buildCommand(process.cwd(), {
      targets: opts.target,
      check: opts.check,
    });
  });

program
  .command("list")
  .description("List available plugin templates")
  .action(async () => {
    await listCommand();
  });

program.parseAsync().catch((err) => {
  // Expected failures (invalid JSON with its position, bad config…) are shown
  // as a plain message; anything else is a bug and keeps its stack trace.
  if (err instanceof UserError) p.log.error(err.message);
  else console.error(err);
  process.exit(1);
});
