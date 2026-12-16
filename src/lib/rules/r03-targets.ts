import {
  catalogFile,
  stageCatalog,
  stageConfig,
  stagedCatalog,
} from "./helpers.js";
import type { Rule } from "./types.js";

/**
 * R03 — `metadata.targets` (B8) is an agmk setting that `claude plugin
 * validate --strict` rejects: it moves to agmk.json. When agmk.json already
 * has `targets`, agmk.json wins and the catalog key is just removed.
 */
export const r03: Rule = {
  id: "R03",
  title: "metadata.targets",
  detect(ctx) {
    const targets = ctx.mp?.metadata?.targets;
    if (!ctx.mp || targets === undefined) return [];
    const keep = ctx.configFile.targets !== undefined;
    return [
      {
        rule: "R03",
        severity: "warn",
        file: catalogFile(ctx),
        message: keep
          ? "metadata.targets is removed: agmk.json already sets targets"
          : "metadata.targets moves to agmk.json (unknown to the catalog schema)",
        fixable: "safe",
        before: JSON.stringify({ targets }),
        after: keep ? undefined : `agmk.json ${JSON.stringify({ targets })}`,
        data: { keep, targets },
      },
    ];
  },
  fix(ctx, finding) {
    const { keep, targets } = finding.data as {
      keep: boolean;
      targets: unknown;
    };
    const staged = stagedCatalog(ctx);
    if (!staged?.mp.metadata || !("targets" in staged.mp.metadata)) return;
    delete staged.mp.metadata.targets;
    if (Object.keys(staged.mp.metadata).length === 0) delete staged.mp.metadata;
    stageCatalog(ctx, staged.mp);
    // Merged into agmk.json as staged: R02 may have just written it.
    if (!keep) stageConfig(ctx, { targets });
  },
};
