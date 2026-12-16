import { DEFAULT_PLUGIN_ROOT } from "../constants.js";
import {
  catalogFile,
  stageCatalog,
  stageConfig,
  stagedCatalog,
} from "./helpers.js";
import type { Rule } from "./types.js";

function normalizeRoot(value: string): string {
  const posix = value.replace(/\\/g, "/").replace(/\/+$/, "");
  return posix.startsWith("./") || posix.startsWith("../")
    ? posix
    : `./${posix}`;
}

/**
 * R02 — `metadata.pluginRoot` (B2): Copilot prefixes it to every source, so
 * once no source is a bare name (after R10) the key is removed. A value other
 * than `./plugins` moves to agmk.json, where agmk still reads it.
 */
export const r02: Rule = {
  id: "R02",
  title: "metadata.pluginRoot",
  detect(ctx) {
    const value = ctx.mp?.metadata?.pluginRoot;
    if (!ctx.mp || value === undefined) return [];
    const bare = ctx.mp.plugins.some(
      (e) =>
        typeof e?.source === "string" &&
        !e.source.startsWith("./") &&
        !e.source.startsWith("../"),
    );
    if (bare) {
      return [
        {
          rule: "R02",
          severity: "warn",
          file: catalogFile(ctx),
          message:
            "metadata.pluginRoot is kept: a source is still a bare name that relies on it (see R10)",
          fixable: "none",
        },
      ];
    }
    const moves =
      typeof value === "string" &&
      normalizeRoot(value) !== DEFAULT_PLUGIN_ROOT &&
      ctx.configFile.pluginRoot === undefined;
    return [
      {
        rule: "R02",
        severity: "warn",
        file: catalogFile(ctx),
        message: `metadata.pluginRoot is removed (Copilot prefixes it to every source)${moves ? `; "${value}" moves to agmk.json` : ""}`,
        fixable: "safe",
        before: JSON.stringify({ pluginRoot: value }),
        after: moves
          ? `agmk.json ${JSON.stringify({ pluginRoot: value })}`
          : undefined,
        data: { moves, value },
      },
    ];
  },
  fix(ctx, finding) {
    const { moves, value } = finding.data as { moves: boolean; value: string };
    const staged = stagedCatalog(ctx);
    if (!staged?.mp.metadata || !("pluginRoot" in staged.mp.metadata)) return;
    delete staged.mp.metadata.pluginRoot;
    if (Object.keys(staged.mp.metadata).length === 0) delete staged.mp.metadata;
    stageCatalog(ctx, staged.mp);
    if (moves) stageConfig(ctx, { pluginRoot: value });
  },
};
