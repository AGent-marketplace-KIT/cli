import path from "node:path";
import {
  claudeManifestFromRoot,
  isAgentPluginsSchema,
} from "../agent-plugins.js";
import type { Marketplace, PluginManifest } from "../marketplace.js";
import {
  MARKED_DOCS,
  type ReconcileInput,
  reconcileCatalog,
  refreshedDoc,
} from "../reconcile.js";
import { catalogFile, stageCatalog, stagedCatalog } from "./helpers.js";
import type { Finding, RepairContext, Rule } from "./types.js";

/** What `sync` reconciles: the readable plugins found under the plugin root. */
function syncInputs(ctx: RepairContext): ReconcileInput[] {
  const inputs: ReconcileInput[] = [];
  for (const plugin of ctx.plugins) {
    if (!plugin.inPluginRoot) continue;
    let manifest: PluginManifest | undefined = plugin.claude;
    if (
      !manifest &&
      plugin.claudeText === undefined &&
      isAgentPluginsSchema(plugin.root?.$schema)
    ) {
      manifest = claudeManifestFromRoot(plugin.root as Record<string, unknown>);
    }
    if (!manifest) continue;
    inputs.push({
      dir: plugin.dir,
      dirName: path.basename(plugin.dir),
      manifest,
    });
  }
  return inputs;
}

function reconciled(ctx: RepairContext, mp: Marketplace): Marketplace {
  const copy = structuredClone(mp);
  reconcileCatalog(ctx.root, copy, syncInputs(ctx));
  return copy;
}

/**
 * R08 — catalog drifted from the plugins on disk: the logic of `agmk sync`
 * (mirrored version, description, author, keywords, homepage; plugins missing
 * from the catalog appended at the end, never reordered) and the plugin lists
 * of README.md / AGENTS.md between the agmk markers.
 */
export const r08: Rule = {
  id: "R08",
  title: "Catalog drift",
  detect(ctx) {
    if (!ctx.mp) return [];
    const findings: Finding[] = [];
    const copy = structuredClone(ctx.mp);
    for (const change of reconcileCatalog(ctx.root, copy, syncInputs(ctx))) {
      findings.push({
        rule: "R08",
        severity: "warn",
        file: catalogFile(ctx),
        message:
          change.kind === "added"
            ? `"${change.name}" is on disk but not in the catalog: appended`
            : `${change.field} of "${change.name}" differs from its plugin.json: updated`,
        fixable: "safe",
        data: { target: "catalog" },
      });
    }
    for (const doc of MARKED_DOCS) {
      const abs = path.join(ctx.root, doc);
      if (!ctx.fs.exists(abs)) continue;
      const text = ctx.fs.readText(abs);
      const updated = refreshedDoc(doc, text, copy);
      if (updated !== undefined && updated !== text) {
        findings.push({
          rule: "R08",
          severity: "warn",
          file: doc,
          message: "plugin list between the agmk markers is out of date",
          fixable: "safe",
          data: { target: doc },
        });
      }
    }
    return findings;
  },
  fix(ctx, finding) {
    const staged = stagedCatalog(ctx);
    if (!staged) return;
    const mp = reconciled(ctx, staged.mp);
    const { target } = finding.data as { target: string };
    if (target === "catalog") {
      stageCatalog(ctx, mp);
      return;
    }
    const abs = path.join(ctx.root, target);
    const text = ctx.fs.readText(abs);
    const updated = refreshedDoc(
      target as (typeof MARKED_DOCS)[number],
      text,
      mp,
    );
    if (updated !== undefined) ctx.fs.write(abs, updated);
  },
};
