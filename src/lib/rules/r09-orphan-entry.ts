import { resolveLocalPluginDir } from "../marketplace.js";
import { relPath } from "./context.js";
import { catalogFile, stageCatalog, stagedCatalog } from "./helpers.js";
import type { Finding, Rule } from "./types.js";

/**
 * R09 — a local source points to a directory that does not exist. With
 * `--unsafe`, the entry is removed and `renames: { "<name>": null }` tells
 * clients the plugin is gone.
 */
export const r09: Rule = {
  id: "R09",
  title: "Orphan catalog entry",
  detect(ctx) {
    if (!ctx.mp) return [];
    const findings: Finding[] = [];
    for (const entry of ctx.mp.plugins) {
      if (!entry || typeof entry !== "object") continue;
      const dir = resolveLocalPluginDir(ctx.root, ctx.config, entry);
      if (!dir || ctx.fs.isDirectory(dir)) continue;
      findings.push({
        rule: "R09",
        severity: "error",
        file: catalogFile(ctx),
        message: `"${entry.name}" points to missing directory ${relPath(ctx.root, dir)}: restore it, or remove the entry (--unsafe adds renames: { "${entry.name}": null })`,
        fixable: "unsafe",
        data: { name: entry.name },
      });
    }
    return findings;
  },
  fix(ctx, finding) {
    const { name } = finding.data as { name: string };
    const staged = stagedCatalog(ctx);
    if (!staged) return;
    const index = staged.mp.plugins.findIndex((e) => e?.name === name);
    if (index === -1) return;
    staged.mp.plugins.splice(index, 1);
    const renames =
      staged.mp.renames && typeof staged.mp.renames === "object"
        ? (staged.mp.renames as Record<string, unknown>)
        : {};
    renames[name] = null;
    staged.mp.renames = renames;
    stageCatalog(ctx, staged.mp);
  },
};
