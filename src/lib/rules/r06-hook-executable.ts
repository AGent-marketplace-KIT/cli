import { hookScripts } from "../plugin-checks.js";
import { relPath } from "./context.js";
import type { Finding, Rule } from "./types.js";

/**
 * R06 — a script that `hooks/hooks.json` runs directly
 * (`${CLAUDE_PLUGIN_ROOT}/…` at the start of the command, quoted or not)
 * lacks the executable bit on disk or in the git index (B5): the hook fails
 * with "Permission denied". Fixed with `chmod 755`, plus
 * `git update-index --chmod=+x` when the file is tracked. Commands run through
 * an interpreter (`bash …/x.sh`) are ignored.
 */
export const r06: Rule = {
  id: "R06",
  title: "Hook script not executable",
  detect(ctx) {
    const findings: Finding[] = [];
    for (const plugin of ctx.plugins) {
      for (const script of hookScripts(plugin.dir, ctx.fs)) {
        if (!ctx.fs.exists(script.abs) || ctx.fs.isDirectory(script.abs))
          continue;
        const missing = ctx.fs.missingExecBits(script.abs);
        if (!missing.disk && !missing.index) continue;
        const where = [
          missing.disk ? "on disk" : undefined,
          missing.index ? "in the git index" : undefined,
        ]
          .filter(Boolean)
          .join(" and ");
        findings.push({
          rule: "R06",
          severity: "error",
          file: relPath(ctx.root, script.abs),
          message: `run by hooks/hooks.json but not executable ${where}`,
          fixable: "safe",
          data: { path: script.abs },
        });
      }
    }
    return findings;
  },
  fix(ctx, finding) {
    ctx.fs.makeExecutable((finding.data as { path: string }).path);
  },
};
