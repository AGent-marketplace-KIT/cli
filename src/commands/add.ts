import fs from "node:fs";
import path from "node:path";
import * as p from "@clack/prompts";
import { readConfig } from "../lib/config.js";
import {
  PLUGIN_TEMPLATES,
  pluginNameError,
  TEMPLATE_DESCRIPTIONS,
} from "../lib/constants.js";
import {
  findMarketplaceRoot,
  pluginRootDir,
  readMarketplace,
  writeMarketplace,
} from "../lib/marketplace.js";
import { pluginTemplateVars, scaffoldPlugin } from "../lib/scaffold.js";
import {
  isRemoteSpec,
  resolveRemoteSource,
  resolveTemplate,
} from "../lib/templates.js";
import { indigo } from "../lib/theme.js";
import { syncCommand } from "./sync.js";

export interface AddOptions {
  description?: string;
  interactive?: boolean;
  /**
   * Clone the remote repo and scaffold from its files (the old behavior),
   * instead of the default: registering it as a remote reference.
   */
  vendor?: boolean;
  /** Branch/tag to pin the remote source to (reference mode). */
  ref?: string;
  /** Commit SHA (40 hex) to pin the remote source to (reference mode). */
  sha?: string;
  /**
   * Portable built-in templates (skill, mcp) also get an Agent Plugins root
   * plugin.json. Default true; `--no-portable` sets false.
   */
  portable?: boolean;
}

export async function addPlugin(
  startDir: string,
  templateArg: string | undefined,
  nameArg: string | undefined,
  opts: AddOptions = {},
): Promise<void> {
  const root = findMarketplaceRoot(startDir);
  if (!root) {
    p.log.error(
      "No .claude-plugin/marketplace.json found here or in any parent directory. Run `agmk init` first.",
    );
    process.exitCode = 1;
    return;
  }

  let templateSpec = templateArg;
  if (!templateSpec) {
    const answer = await p.select({
      message: "Plugin template",
      options: PLUGIN_TEMPLATES.map((t) => ({
        value: t as string,
        label: t,
        hint: TEMPLATE_DESCRIPTIONS[t],
      })),
    });
    if (p.isCancel(answer)) return cancel();
    templateSpec = answer;
  }

  // A remote git spec is referenced (no clone) by default; --vendor opts back
  // into cloning it and scaffolding from its files. Built-in names and local
  // paths are always scaffolded.
  const reference = isRemoteSpec(templateSpec) && opts.vendor !== true;

  let name = nameArg;
  if (!name) {
    const answer = await p.text({
      message: "Plugin name (kebab-case)",
      placeholder: "my-plugin",
      validate: (v) => pluginNameError(v),
    });
    if (p.isCancel(answer)) return cancel();
    name = answer;
  }
  const nameError = pluginNameError(name);
  if (nameError) {
    p.log.error(`Plugin name ${nameError}.`);
    process.exitCode = 1;
    return;
  }

  const mp = readMarketplace(root);
  const config = readConfig(root, mp);
  if (mp.plugins.some((e) => e.name === name)) {
    p.log.error(`A plugin named "${name}" already exists in the catalog.`);
    process.exitCode = 1;
    return;
  }

  let description = opts.description;
  if (description === undefined && opts.interactive !== false) {
    const answer = await p.text({
      message: "One-line description",
      defaultValue: "",
      placeholder: `What does ${name} do?`,
    });
    if (p.isCancel(answer)) return cancel();
    description = answer;
  }
  description = description || `TODO: describe what ${name} does.`;

  // Reference mode (default for remote git specs): register the git source as a
  // remote reference. Nothing is cloned and no files are created — the agent
  // fetches the plugin from its own repo at install time, and its
  // version/manifest live there, not in this catalog.
  if (reference) {
    let remote: ReturnType<typeof resolveRemoteSource>;
    try {
      remote = resolveRemoteSource(templateSpec, {
        ref: opts.ref,
        sha: opts.sha,
      });
    } catch (err) {
      p.log.error((err as Error).message);
      process.exitCode = 1;
      return;
    }
    mp.plugins.push({ name, source: remote.source, description });
    writeMarketplace(root, mp);
    await syncCommand(root, { quiet: true });

    p.log.success(
      `Registered ${indigo(name)} as a remote plugin (${remote.label}) in marketplace.json — nothing was cloned.`,
    );
    p.log.info(
      `Claude Code fetches it from the source at install time:\n  claude\n  /plugin marketplace add ${root}\n  /plugin install ${name}@${mp.name}\n(pass --vendor to clone it into ${config.pluginRoot} instead)`,
    );
    return;
  }

  const destDir = path.join(pluginRootDir(root, config), name);
  if (fs.existsSync(destDir)) {
    p.log.error(`Directory already exists: ${destDir}`);
    process.exitCode = 1;
    return;
  }

  const vars = pluginTemplateVars(
    name,
    description,
    mp.owner?.name ?? "Unknown",
  );

  let resolved: ReturnType<typeof resolveTemplate>;
  try {
    resolved = resolveTemplate(templateSpec);
  } catch (err) {
    p.log.error((err as Error).message);
    process.exitCode = 1;
    return;
  }

  // Write every file and read the manifest back BEFORE touching the catalog:
  // on any failure the new directory is removed, so the marketplace is never
  // left with an entry pointing at a broken plugin.
  try {
    scaffoldPlugin(resolved, destDir, vars, {
      overrideDescription: Boolean(opts.description),
      portable: opts.portable,
    });
  } catch (err) {
    fs.rmSync(destDir, { recursive: true, force: true });
    p.log.error(
      `Could not scaffold "${name}" from ${resolved.label}: ${(err as Error).message}`,
    );
    process.exitCode = 1;
    return;
  } finally {
    if (resolved.cleanup)
      fs.rmSync(resolved.cleanup, { recursive: true, force: true });
  }
  const template = resolved.label;

  // Register in the catalog with a marketplace-root-relative source: `./`
  // paths are the only form every client resolves the same way (Copilot
  // prefixes pluginRoot to all sources).
  const source = `./${path.relative(root, destDir).split(path.sep).join("/")}`;
  mp.plugins.push({ name, source, description, version: "0.1.0" });
  writeMarketplace(root, mp);

  // Keep README plugin list in sync.
  await syncCommand(root, { quiet: true });

  p.log.success(
    `Created ${indigo(path.relative(startDir, destDir) || destDir)} (${template} template) and registered it in marketplace.json`,
  );
  p.log.info(
    `Edit the generated files, then test locally:\n  claude\n  /plugin marketplace add ${root}\n  /plugin install ${name}@${mp.name}`,
  );
}

function cancel(): void {
  p.cancel("Cancelled.");
  process.exitCode = 1;
}
