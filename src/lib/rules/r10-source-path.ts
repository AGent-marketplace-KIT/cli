import path from "node:path";
import { relPath } from "./context.js";
import { catalogFile, stageCatalog, stagedCatalog } from "./helpers.js";
import type { Finding, Rule } from "./types.js";

interface SourceFix {
  name: string;
  before: string;
  after: string;
}

/**
 * R10 — string sources in the only form every client resolves the same way:
 * `./` + a POSIX path. A bare name (resolved under the current plugin root),
 * backslashes or a trailing `/` are normalized. A path that leaves the
 * repository, or a bare name whose directory does not exist, is reported.
 */
export const r10: Rule = {
  id: "R10",
  title: "Source path",
  detect(ctx) {
    if (!ctx.mp) return [];
    const findings: Finding[] = [];
    for (const entry of ctx.mp.plugins) {
      const src = entry?.source;
      if (typeof src !== "string") continue;
      const posix = src.replace(/\\/g, "/").replace(/\/+$/, "");
      const bare = !posix.startsWith("./") && !posix.startsWith("../");
      const abs = bare
        ? path.resolve(ctx.root, ctx.config.pluginRoot, posix)
        : path.resolve(ctx.root, posix);
      const rel = relPath(ctx.root, abs);
      if (rel === ".." || rel.startsWith("../") || path.isAbsolute(rel)) {
        findings.push({
          rule: "R10",
          severity: "error",
          file: catalogFile(ctx),
          message: `"${entry.name}": source "${src}" points outside the repository`,
          fixable: "none",
        });
        continue;
      }
      const after = `./${rel}`;
      if (after === src) continue;
      if (bare && !ctx.fs.isDirectory(abs)) {
        findings.push({
          rule: "R10",
          severity: "error",
          file: catalogFile(ctx),
          message: `"${entry.name}": bare source "${src}" cannot be converted to a ./ path, ${rel} does not exist`,
          fixable: "none",
        });
        continue;
      }
      findings.push({
        rule: "R10",
        severity: "warn",
        file: catalogFile(ctx),
        message: `"${entry.name}": source "${src}" becomes "${after}"${bare ? " (bare names are resolved differently by each client)" : ""}`,
        fixable: "safe",
        before: src,
        after,
        data: { name: entry.name, before: src, after } satisfies SourceFix,
      });
    }
    return findings;
  },
  fix(ctx, finding) {
    const { name, before, after } = finding.data as SourceFix;
    const staged = stagedCatalog(ctx);
    if (!staged) return;
    const entry = staged.mp.plugins.find(
      (e) => e?.name === name && e.source === before,
    );
    if (!entry) return;
    entry.source = after;
    stageCatalog(ctx, staged.mp);
  },
};
