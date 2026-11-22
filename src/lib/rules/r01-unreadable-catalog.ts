import { CONFIG_FILE } from "../config.js";
import { catalogFile } from "./helpers.js";
import type { Rule } from "./types.js";

/**
 * R01 — the catalog (or agmk.json) cannot be read. Nothing is guessed: the
 * position of the error is reported, and every rule that reads the catalog is
 * skipped.
 */
export const r01: Rule = {
  id: "R01",
  title: "Unreadable catalog",
  detect(ctx) {
    const findings = [];
    if (ctx.catalogError) {
      findings.push({
        rule: "R01",
        severity: "error" as const,
        file: catalogFile(ctx),
        message: `${ctx.catalogError} — fix it by hand; the rules that read the catalog are skipped`,
        fixable: "none" as const,
      });
    }
    if (ctx.configError) {
      findings.push({
        rule: "R01",
        severity: "error" as const,
        file: CONFIG_FILE,
        message: `${ctx.configError} — fix it by hand`,
        fixable: "none" as const,
      });
    }
    return findings;
  },
};
