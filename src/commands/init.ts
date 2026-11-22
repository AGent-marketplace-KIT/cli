import fs from "node:fs";
import path from "node:path";
import * as p from "@clack/prompts";
import {
  AGENT_ADAPTERS,
  DEFAULT_AGENTS,
  getAdapter,
  parseAgentList,
  renderAgentsMd,
  renderInstallSections,
  renderTeamSections,
  TIER_LABELS,
} from "../lib/agents.js";
import { isBuildable } from "../lib/build-targets.js";
import { readConfig, readConfigFile, writeConfig } from "../lib/config.js";
import {
  DEFAULT_PLUGIN_ROOT,
  isValidEmail,
  MARKETPLACE_SCHEMA_URL,
  marketplaceNameError,
  PLUGIN_TEMPLATES,
  pluginNameError,
  TEMPLATE_DESCRIPTIONS,
} from "../lib/constants.js";
import {
  agmkVersion,
  readJson,
  renderTemplate,
  templatesDir,
  writeJson,
} from "../lib/fsutils.js";
import {
  getOriginUrl,
  gitInit,
  isGitAvailable,
  isGitRepo,
  isInsideGitRepo,
  parseRemoteUrl,
  type RemoteInfo,
} from "../lib/git.js";
import {
  type Marketplace,
  marketplacePath,
  type PluginEntry,
} from "../lib/marketplace.js";
import {
  pluginManifestPath,
  pluginTemplateVars,
  scaffoldPlugin,
} from "../lib/scaffold.js";
import { resolveTemplate } from "../lib/templates.js";
import { banner } from "../lib/theme.js";
import { addPlugin } from "./add.js";

export interface InitOptions {
  name?: string;
  owner?: string;
  email?: string;
  description?: string;
  repo?: string;
  ci?: "github" | "gitlab" | "none";
  agents?: string;
  yes?: boolean;
  /**
   * Re-run init in a directory that already holds a marketplace. The catalog is
   * rewritten (its plugin entries are kept); user-owned files are never
   * overwritten either way (see writeIfAbsent).
   */
  force?: boolean;
  /**
   * Scaffold a standalone plugin (no marketplace) instead. `true` when `--plugin`
   * is passed without a value (template is then prompted / defaults to skill);
   * a string is the chosen template spec.
   */
  plugin?: string | boolean;
  /** With --plugin: write the Agent Plugins root manifest (default true). */
  portable?: boolean;
}

/** Lines every generated .gitignore contains. */
const GITIGNORE_LINES = ["node_modules/", ".DS_Store", "*.log"];

/**
 * Write `content` unless the file exists, recording skipped paths. Used for the
 * files `init` creates but must never overwrite once they exist, because the
 * user may have edited them: README.md, AGENTS.md, examples/team-settings.json
 * and the CI file.
 */
function writeIfAbsent(
  root: string,
  relPath: string,
  content: string,
  skipped: string[],
): void {
  const abs = path.join(root, relPath);
  if (fs.existsSync(abs)) {
    skipped.push(relPath);
    return;
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

/** Create .gitignore, or append only the lines an existing one is missing. */
export function mergeGitignore(file: string, lines: string[]): void {
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, [...lines, ""].join("\n"));
    return;
  }
  const current = fs.readFileSync(file, "utf8");
  const present = new Set(current.split(/\r?\n/).map((l) => l.trim()));
  const missing = lines.filter((l) => !present.has(l));
  if (missing.length === 0) return;
  const sep = current === "" || current.endsWith("\n") ? "" : "\n";
  fs.writeFileSync(file, `${current}${sep}${missing.join("\n")}\n`);
}

function validateName(name: string): string | undefined {
  const err = marketplaceNameError(name);
  return err ? `Name ${err}` : undefined;
}

/** Owner email: optional, but Copilot rejects the marketplace when invalid. */
function emailError(email: string): string | undefined {
  if (email === "" || isValidEmail(email)) return undefined;
  return `"${email}" is not a valid email address (Copilot rejects marketplaces with an invalid owner.email)`;
}

function marketplaceTpl(file: string): string {
  return fs.readFileSync(
    path.join(templatesDir(), "marketplace", file),
    "utf8",
  );
}

/** Build the argument for `/plugin marketplace add`, forge-agnostic. */
function addArgument(remote: RemoteInfo | undefined): string {
  if (!remote) return "<git-url-or-owner/repo>";
  return remote.isGitHub && remote.slug ? remote.slug : remote.httpsUrl;
}

/**
 * Build the extraKnownMarketplaces source object, forge-agnostic. Outside
 * github.com the repository is a `git` source: for Claude Code a `url` source
 * is a direct link to a marketplace.json file, not a repository.
 */
function teamSource(remote: RemoteInfo | undefined): string {
  const source =
    remote?.isGitHub && remote.slug
      ? { source: "github", repo: remote.slug }
      : {
          source: "git",
          url: remote?.httpsUrl ?? "https://<git-host>/<owner>/<repo>.git",
        };
  return JSON.stringify(source, null, 2)
    .split("\n")
    .map((line, i) => (i === 0 ? line : `      ${line}`))
    .join("\n");
}

/**
 * Scaffold a standalone plugin (a directory with `.claude-plugin/plugin.json`
 * and its content) without a surrounding marketplace. The result is its own
 * git repo, ready to be referenced from any marketplace with `agmk add`.
 */
async function initPlugin(
  targetDir: string,
  templateSpec: string | boolean,
  opts: InitOptions,
): Promise<void> {
  p.intro(banner("agmk init --plugin"));

  const defaultName = path
    .basename(targetDir)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  // Template: use the --plugin value, else prompt (or default to skill with -y).
  let spec = typeof templateSpec === "string" ? templateSpec : undefined;
  if (!spec) {
    if (opts.yes) {
      spec = "skill";
    } else {
      const answer = await p.select({
        message: "Plugin template",
        options: PLUGIN_TEMPLATES.map((t) => ({
          value: t as string,
          label: t,
          hint: TEMPLATE_DESCRIPTIONS[t],
        })),
      });
      if (p.isCancel(answer)) return cancel();
      spec = answer;
    }
  }

  let name = opts.name;
  if (!name && !opts.yes) {
    const answer = await p.text({
      message: "Plugin name (kebab-case)",
      initialValue: defaultName,
      validate: (v) => pluginNameError(v),
    });
    if (p.isCancel(answer)) return cancel();
    name = answer;
  }
  name = name || defaultName;
  const pluginError = pluginNameError(name);
  if (pluginError) {
    p.log.error(`Plugin name ${pluginError}.`);
    process.exitCode = 1;
    return;
  }

  let description = opts.description;
  if (description === undefined && !opts.yes) {
    const answer = await p.text({
      message: "One-line description",
      defaultValue: "",
      placeholder: `What does ${name} do?`,
    });
    if (p.isCancel(answer)) return cancel();
    description = answer;
  }
  description = description || `TODO: describe what ${name} does.`;

  // Don't clobber an existing plugin (or marketplace) in the target dir.
  const manifestPath = pluginManifestPath(targetDir);
  if (fs.existsSync(manifestPath)) {
    p.log.error(`A plugin already exists here: ${manifestPath}`);
    process.exitCode = 1;
    return;
  }

  const s = p.spinner();
  s.start("Scaffolding plugin");
  const dirExisted = fs.existsSync(targetDir);
  fs.mkdirSync(targetDir, { recursive: true });

  const vars = pluginTemplateVars(name, description, opts.owner || "Unknown");

  let resolved: ReturnType<typeof resolveTemplate>;
  try {
    resolved = resolveTemplate(spec);
  } catch (err) {
    s.stop("Scaffolding failed");
    p.log.error((err as Error).message);
    process.exitCode = 1;
    return;
  }
  try {
    scaffoldPlugin(resolved, targetDir, vars, {
      overrideDescription: Boolean(opts.description),
      portable: opts.portable,
    });
  } catch (err) {
    // Leave no half-written plugin behind: drop the directory we created, or
    // just the manifest when scaffolding into a directory that already existed.
    if (dirExisted) fs.rmSync(manifestPath, { force: true });
    else fs.rmSync(targetDir, { recursive: true, force: true });
    s.stop("Scaffolding failed");
    p.log.error((err as Error).message);
    process.exitCode = 1;
    return;
  } finally {
    if (resolved.cleanup)
      fs.rmSync(resolved.cleanup, { recursive: true, force: true });
  }

  // Make it its own repo so it can be pushed and referenced remotely — but only
  // when it isn't already inside one (e.g. dropped into a marketplace's
  // plugins/), to avoid creating a nested git repo.
  const standalone = !isInsideGitRepo(targetDir);
  if (standalone) {
    const gitignore = path.join(targetDir, ".gitignore");
    if (!fs.existsSync(gitignore)) {
      fs.writeFileSync(gitignore, [...GITIGNORE_LINES, ""].join("\n"));
    }
    if (isGitAvailable()) {
      try {
        gitInit(targetDir);
      } catch {
        p.log.warn("git init failed; initialize the repository manually.");
      }
    }
  }

  s.stop("Plugin scaffolded");

  const rel = path.relative(process.cwd(), targetDir) || ".";
  p.note(
    [
      `Standalone plugin "${name}" (${resolved.label}) — no marketplace was created.`,
      "",
      "Distribute it either way:",
      "  • Push this folder to its own git repo, then reference it from a",
      `    marketplace:  agmk add <owner/repo> ${name}`,
      "  • Or drop it into an existing marketplace's plugins/ and run:",
      "    agmk sync",
    ].join("\n"),
    `Next steps  (cd ${rel})`,
  );
  p.outro("Done ✔");
}

export async function initCommand(
  dirArg: string | undefined,
  opts: InitOptions,
): Promise<void> {
  const targetDir = path.resolve(dirArg ?? ".");

  // Standalone-plugin mode: scaffold just a plugin directory, no marketplace.
  if (opts.plugin) {
    return initPlugin(targetDir, opts.plugin, opts);
  }

  p.intro(banner("agmk init"));

  // Never replace an existing catalog by accident: its entries would be lost.
  const existingCatalogPath = marketplacePath(targetDir);
  let existingPlugins: PluginEntry[] = [];
  let existingCatalog: Marketplace | undefined;
  if (fs.existsSync(existingCatalogPath)) {
    if (!opts.force) {
      p.log.error(
        `A marketplace already exists here: ${existingCatalogPath}\n` +
          "Re-run with --force to rewrite its catalog header (plugin entries are kept; README.md, AGENTS.md, CI and other existing files are never overwritten).",
      );
      process.exitCode = 1;
      return;
    }
    try {
      const existing = readJson<Marketplace>(existingCatalogPath);
      if (Array.isArray(existing.plugins)) existingPlugins = existing.plugins;
      existingCatalog = existing;
    } catch {
      p.log.warn(
        `${existingCatalogPath} is not valid JSON: it is replaced by a fresh catalog (--force).`,
      );
    }
  }

  const defaultName = path
    .basename(targetDir)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  // Detect an existing git remote to prefill install instructions.
  const gitAvailable = isGitAvailable();
  const existingRemote =
    gitAvailable && fs.existsSync(targetDir)
      ? getOriginUrl(targetDir)
      : undefined;

  let name = opts.name;
  let owner = opts.owner;
  let email = opts.email;
  let description = opts.description;
  let repoUrl = opts.repo ?? existingRemote;
  let ci = opts.ci;
  let agentsRaw = opts.agents;

  if (!opts.yes) {
    if (!name) {
      const answer = await p.text({
        message:
          "Marketplace name (kebab-case, shown in /plugin install <plugin>@<name>)",
        initialValue: defaultName,
        validate: (v) => validateName(v),
      });
      if (p.isCancel(answer)) return cancel();
      name = answer;
    }
    if (!owner) {
      const answer = await p.text({
        message: "Owner name (person or team)",
        placeholder: "Your Team",
        validate: (v) => (v.trim() ? undefined : "Owner name is required"),
      });
      if (p.isCancel(answer)) return cancel();
      owner = answer;
    }
    if (email === undefined) {
      const answer = await p.text({
        message: "Owner email (optional)",
        defaultValue: "",
        placeholder: "team@example.com",
        validate: (v) => emailError(v ?? ""),
      });
      if (p.isCancel(answer)) return cancel();
      email = answer;
    }
    if (description === undefined) {
      const answer = await p.text({
        message: "Short description",
        defaultValue: "",
        placeholder: "A curated collection of Claude Code plugins",
      });
      if (p.isCancel(answer)) return cancel();
      description = answer;
    }
    if (repoUrl === undefined) {
      const answer = await p.text({
        message:
          "Git remote URL where this marketplace will be pushed (optional, any forge)",
        defaultValue: "",
        placeholder: "git@gitlab.example.com:team/my-marketplace.git",
      });
      if (p.isCancel(answer)) return cancel();
      repoUrl = answer || undefined;
    }
    if (!ci) {
      const answer = await p.select({
        message: "CI validation workflow",
        options: [
          { value: "github" as const, label: "GitHub Actions" },
          { value: "gitlab" as const, label: "GitLab CI" },
          { value: "none" as const, label: "None" },
        ],
        initialValue: parseRemoteUrl(repoUrl ?? "")?.isGitLab
          ? ("gitlab" as const)
          : ("github" as const),
      });
      if (p.isCancel(answer)) return cancel();
      ci = answer;
    }
    if (agentsRaw === undefined) {
      const answer = await p.multiselect({
        message: "Target coding agents (space to toggle)",
        options: AGENT_ADAPTERS.map((a) => ({
          value: a.id,
          label: `${a.label}${a.tier === 1 ? "" : `  (tier ${a.tier}: ${TIER_LABELS[a.tier]})`}`,
        })),
        initialValues: DEFAULT_AGENTS,
        required: true,
      });
      if (p.isCancel(answer)) return cancel();
      agentsRaw = (answer as string[]).join(",");
    }
  }

  // Non-interactive fallbacks and validation.
  name = name || defaultName;
  const nameError = validateName(name);
  if (nameError) {
    p.log.error(nameError);
    process.exitCode = 1;
    return;
  }
  owner = owner || "Unknown Owner";
  ci = ci ?? "github";
  const badEmail = email ? emailError(email) : undefined;
  if (badEmail) {
    p.log.error(`Owner email ${badEmail}.`);
    process.exitCode = 1;
    return;
  }

  // Resolve target agents.
  const {
    ids: agentIds,
    unknown,
    deprecated,
  } = parseAgentList(agentsRaw ?? DEFAULT_AGENTS.join(","));
  for (const warning of deprecated) p.log.warn(warning);
  if (unknown.length > 0) {
    p.log.warn(
      `Unknown agent(s) ignored: ${unknown.join(", ")}. Known: ${AGENT_ADAPTERS.map((a) => a.id).join(", ")}.`,
    );
  }
  const targets = agentIds.length > 0 ? agentIds : [...DEFAULT_AGENTS];

  const remote = repoUrl ? parseRemoteUrl(repoUrl) : undefined;
  if (repoUrl && !remote) {
    p.log.warn(
      `Could not parse remote URL "${repoUrl}"; install instructions will use placeholders.`,
    );
  }

  const s = p.spinner();
  s.start("Scaffolding marketplace");

  fs.mkdirSync(targetDir, { recursive: true });

  // 1. Catalog: only fields every client knows. The description sits at the
  //    root (where Claude Code reads it); agmk's own settings go to agmk.json.
  const marketplace: Marketplace = {
    $schema: MARKETPLACE_SCHEMA_URL,
    name,
    owner: { name: owner, ...(email ? { email } : {}) },
    ...(description ? { description } : {}),
    metadata: { version: "1.0.0" },
    plugins: existingPlugins,
  };
  writeJson(existingCatalogPath, marketplace);
  // Re-running over an existing marketplace (--force) keeps its plugin root,
  // wherever it was configured, so its plugins keep resolving.
  const pluginRoot =
    readConfigFile(targetDir).pluginRoot ??
    (existingCatalog
      ? readConfig(targetDir, existingCatalog).pluginRoot
      : DEFAULT_PLUGIN_ROOT);
  writeConfig(targetDir, { pluginRoot, targets });

  // 2. Plugin root
  const pluginDir = path.resolve(targetDir, pluginRoot);
  fs.mkdirSync(pluginDir, { recursive: true });
  const gitkeep = path.join(pluginDir, ".gitkeep");
  if (!fs.existsSync(gitkeep)) fs.writeFileSync(gitkeep, "");

  // 3. README (install + team sections composed from the selected agents),
  //    AGENTS.md, and a team-settings example.
  const desc = description || "A curated collection of agent plugins.";
  const mktArg = addArgument(remote);
  const teamBlock = teamSource(remote);
  const vars = {
    agmkVersion: agmkVersion(),
    marketplaceName: name,
    description: desc,
    addArgument: mktArg,
    teamSource: teamBlock,
    installSections: renderInstallSections(targets, mktArg, name),
    teamSections: renderTeamSections(targets, teamBlock, name),
  };
  //    These files are only created, never replaced.
  const skipped: string[] = [];
  writeIfAbsent(
    targetDir,
    "README.md",
    renderTemplate(marketplaceTpl("README.md.tpl"), vars),
    skipped,
  );
  writeIfAbsent(
    targetDir,
    "AGENTS.md",
    renderAgentsMd(name, desc, targets),
    skipped,
  );
  writeIfAbsent(
    targetDir,
    "examples/team-settings.json",
    renderTemplate(marketplaceTpl("team-settings.json.tpl"), vars),
    skipped,
  );

  // 4. CI
  if (ci === "github") {
    writeIfAbsent(
      targetDir,
      ".github/workflows/validate.yml",
      renderTemplate(marketplaceTpl("github-validate.yml.tpl"), vars),
      skipped,
    );
  } else if (ci === "gitlab") {
    writeIfAbsent(
      targetDir,
      ".gitlab-ci.yml",
      renderTemplate(marketplaceTpl("gitlab-ci.yml.tpl"), vars),
      skipped,
    );
  }

  // 5. .gitignore (existing: only the missing lines are appended) + git init
  mergeGitignore(path.join(targetDir, ".gitignore"), GITIGNORE_LINES);
  if (gitAvailable && !isGitRepo(targetDir)) {
    try {
      gitInit(targetDir);
    } catch {
      p.log.warn("git init failed; initialize the repository manually.");
    }
  }

  s.stop("Marketplace scaffolded");

  if (existingPlugins.length > 0) {
    p.log.info(
      `Kept the ${existingPlugins.length} existing plugin entr${existingPlugins.length === 1 ? "y" : "ies"} of the catalog.`,
    );
  }
  if (skipped.length > 0) {
    p.log.warn(
      `Existing file(s) left untouched (not overwritten):\n  ${skipped.join("\n  ")}`,
    );
  }

  // 6. Optional starter plugin
  if (!opts.yes) {
    const wantStarter = await p.confirm({
      message: "Add a starter plugin now?",
      initialValue: true,
    });
    if (!p.isCancel(wantStarter) && wantStarter) {
      await addPlugin(targetDir, undefined, undefined, { interactive: true });
    }
  }

  const rel = path.relative(process.cwd(), targetDir) || ".";
  p.note(
    [
      `cd ${rel}`,
      remote
        ? `git remote add origin ${remote.httpsUrl}  # if not already set`
        : "git remote add origin <your-git-url>",
      "agmk add skill my-first-skill",
      "agmk validate",
      "git add -A && git commit -m 'feat: initial marketplace'",
      "git push -u origin main",
      "",
      `Target agents: ${targets.map((id) => getAdapter(id)?.label ?? id).join(", ")}`,
      `Native install (no build): ${
        targets
          .filter((id) => getAdapter(id)?.tier === 1)
          .map((id) => getAdapter(id)?.label)
          .join(", ") || "none"
      }`,
    ].join("\n"),
    "Next steps",
  );

  const labels = (ids: string[]) =>
    ids.map((id) => getAdapter(id)?.label ?? id).join(", ");
  const buildable = targets.filter(isBuildable);
  if (buildable.length > 0) {
    p.log.info(
      `Run \`agmk build\` to generate the registries for: ${labels(buildable)}.`,
    );
  }
  const portable = targets.filter((id) => getAdapter(id)?.tier === 3);
  if (portable.length > 0) {
    p.log.info(
      `${labels(portable)}: install the portable plugins (root plugin.json, Agent Plugins standard) from the client; plugins with commands, agents or hooks are not portable.`,
    );
  }
  const intent = targets.filter((id) => getAdapter(id)?.tier === 4);
  if (intent.length > 0) {
    p.log.warn(
      `Recorded as an intent only, agmk generates nothing for them yet: ${labels(intent)}.`,
    );
  }
  p.outro("Done ✔");
}

function cancel(): void {
  p.cancel("Cancelled.");
  process.exitCode = 1;
}
