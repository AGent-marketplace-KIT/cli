import path from "node:path";
import {
  PLUGINS_END,
  PLUGINS_START,
  renderAgentsPluginList,
  renderPluginTable,
  replaceBetweenMarkers,
} from "./docs.js";
import type { Marketplace, PluginManifest } from "./marketplace.js";

/** Catalog fields mirrored from each local plugin's manifest. */
export const MIRRORED_FIELDS = [
  "version",
  "description",
  "author",
  "keywords",
  "homepage",
] as const;

export interface ReconcileInput {
  /** Absolute plugin directory. */
  dir: string;
  dirName: string;
  manifest: PluginManifest;
}

export interface ReconcileChange {
  kind: "added" | "updated";
  name: string;
  field?: (typeof MIRRORED_FIELDS)[number];
  /** Human line, e.g. `+ added "x" to the catalog`. */
  message: string;
}

/**
 * Reconcile the catalog with the local plugins' manifests (the source of
 * truth), in place: missing plugins are appended at the end — the existing
 * order is never changed — and drifted mirrored fields are updated.
 * Deterministic: same input, same output. Used by `sync` and `repair` (R08).
 */
export function reconcileCatalog(
  root: string,
  mp: Marketplace,
  locals: ReconcileInput[],
): ReconcileChange[] {
  const changes: ReconcileChange[] = [];
  for (const local of locals) {
    const manifest = local.manifest;
    const name = manifest.name || local.dirName;
    let entry = mp.plugins.find((e) => e.name === name);
    if (!entry) {
      // `./` paths are the only form every client resolves the same way
      // (Copilot prefixes pluginRoot to all sources).
      entry = {
        name,
        source: `./${path.relative(root, local.dir).split(path.sep).join("/")}`,
      };
      mp.plugins.push(entry);
      changes.push({
        kind: "added",
        name,
        message: `+ added "${name}" to the catalog`,
      });
    }
    for (const field of MIRRORED_FIELDS) {
      const value = manifest[field];
      if (
        value !== undefined &&
        JSON.stringify(entry[field]) !== JSON.stringify(value)
      ) {
        entry[field] = value as never;
        changes.push({
          kind: "updated",
          name,
          field,
          message: `~ updated ${field} of "${name}"`,
        });
      }
    }
  }
  return changes;
}

/** Docs whose plugin list agmk maintains between markers. */
export const MARKED_DOCS = ["README.md", "AGENTS.md"] as const;

/**
 * The doc content with its plugin list refreshed, or undefined when the
 * markers are missing (a hand-written file is never touched).
 */
export function refreshedDoc(
  relPath: (typeof MARKED_DOCS)[number],
  content: string,
  mp: Marketplace,
): string | undefined {
  const body =
    relPath === "README.md"
      ? renderPluginTable(mp.plugins)
      : renderAgentsPluginList(mp.plugins);
  return replaceBetweenMarkers(content, PLUGINS_START, PLUGINS_END, body);
}
