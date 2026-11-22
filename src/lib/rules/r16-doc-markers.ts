import path from "node:path";
import { PLUGINS_END, PLUGINS_START } from "../docs.js";
import { MARKED_DOCS } from "../reconcile.js";
import type { Finding, Rule } from "./types.js";

/**
 * R16 — README.md or AGENTS.md without the `agmk:plugins` markers: their
 * plugin list is not maintained. Reported only: a hand-written file is never
 * edited.
 */
export const r16: Rule = {
  id: "R16",
  title: "Documentation markers",
  detect(ctx) {
    const findings: Finding[] = [];
    for (const doc of MARKED_DOCS) {
      const abs = path.join(ctx.root, doc);
      if (!ctx.fs.exists(abs)) continue;
      const text = ctx.fs.readText(abs);
      const start = text.indexOf(PLUGINS_START);
      const end = text.indexOf(PLUGINS_END);
      if (start !== -1 && end > start) continue;
      findings.push({
        rule: "R16",
        severity: "warn",
        file: doc,
        message: `no ${PLUGINS_START} … ${PLUGINS_END} markers: the plugin list is not maintained (add the markers to opt in)`,
        fixable: "none",
      });
    }
    return findings;
  },
};
