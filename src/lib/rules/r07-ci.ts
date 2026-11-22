import path from "node:path";
import { relPath } from "./context.js";
import type { Finding, Rule } from "./types.js";

/** `npx agmk` / `npx --yes agmk`: a package that does not exist on npm. */
const BROKEN_NPX = /npx (?:--yes )?agmk\b(?!-)/g;
/** The former package name: reported, never rewritten. */
const OLD_NPX = /npx (?:--yes )?agkit\b(?!-)/;

function ciFiles(ctx: Parameters<Rule["detect"]>[0]): string[] {
  const files: string[] = [];
  const wf = path.join(ctx.root, ".github", "workflows");
  for (const d of ctx.fs.list(wf)) {
    if (!d.dir && /\.ya?ml$/.test(d.name)) files.push(path.join(wf, d.name));
  }
  const gitlab = path.join(ctx.root, ".gitlab-ci.yml");
  if (ctx.fs.exists(gitlab)) files.push(gitlab);
  return files;
}

/**
 * R07 — generated CI that calls `npx agmk` (B1): replaced by the scoped
 * package pinned to the exact running version. `npx agkit` (the old name) is
 * only reported.
 */
export const r07: Rule = {
  id: "R07",
  title: "Broken CI command",
  detect(ctx) {
    const findings: Finding[] = [];
    const replacement = `npx --yes @agmkit/cli@${ctx.options.agmkVersion}`;
    for (const abs of ciFiles(ctx)) {
      const text = ctx.fs.readText(abs);
      const file = relPath(ctx.root, abs);
      const matches = text.match(BROKEN_NPX);
      if (matches) {
        findings.push({
          rule: "R07",
          severity: "error",
          file,
          message: `"${matches[0]}" runs a package that does not exist on npm; it becomes "${replacement}"`,
          fixable: "safe",
          before: matches[0],
          after: replacement,
          data: { path: abs },
        });
      }
      if (OLD_NPX.test(text)) {
        findings.push({
          rule: "R07",
          severity: "warn",
          file,
          message:
            'runs "npx agkit", the former name of agmk: replace it with "npx --yes @agmkit/cli@<version>" by hand',
          fixable: "none",
        });
      }
    }
    return findings;
  },
  fix(ctx, finding) {
    const { path: abs } = finding.data as { path: string };
    const text = ctx.fs.readText(abs);
    ctx.fs.write(
      abs,
      text.replace(
        BROKEN_NPX,
        () => `npx --yes @agmkit/cli@${ctx.options.agmkVersion}`,
      ),
    );
  },
};
