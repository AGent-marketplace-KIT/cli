import {
  isReservedMarketplaceName,
  isValidEmail,
  MAX_NAME_LENGTH,
} from "../constants.js";
import { relPath } from "./context.js";
import { catalogFile } from "./helpers.js";
import type { Finding, Rule } from "./types.js";

/**
 * R15 — values another client refuses, reported with the faulty value:
 * `owner.email` Copilot rejects (the whole marketplace then fails), a reserved
 * marketplace name or variant, a name longer than 64 characters. A plugin's
 * invalid `author.email` is a warning.
 */
export const r15: Rule = {
  id: "R15",
  title: "Values refused by other clients",
  detect(ctx) {
    if (!ctx.mp) return [];
    const findings: Finding[] = [];
    const file = catalogFile(ctx);
    const email = ctx.mp.owner?.email;
    if (typeof email === "string" && !isValidEmail(email)) {
      findings.push({
        rule: "R15",
        severity: "error",
        file,
        message: `owner.email "${email}" is refused by Copilot (the whole marketplace fails to load): fix it by hand`,
        fixable: "none",
      });
    }
    const name = ctx.mp.name;
    if (typeof name === "string") {
      if (isReservedMarketplaceName(name)) {
        findings.push({
          rule: "R15",
          severity: "error",
          file,
          message: `marketplace name "${name}" is reserved by Claude Code: rename it by hand`,
          fixable: "none",
        });
      }
      if (name.length > MAX_NAME_LENGTH) {
        findings.push({
          rule: "R15",
          severity: "error",
          file,
          message: `marketplace name "${name}" is ${name.length} characters long (max ${MAX_NAME_LENGTH})`,
          fixable: "none",
        });
      }
    }
    for (const entry of ctx.mp.plugins) {
      if (
        typeof entry?.name === "string" &&
        entry.name.length > MAX_NAME_LENGTH
      ) {
        findings.push({
          rule: "R15",
          severity: "error",
          file,
          message: `plugin name "${entry.name}" is ${entry.name.length} characters long (max ${MAX_NAME_LENGTH})`,
          fixable: "none",
        });
      }
    }
    for (const plugin of ctx.plugins) {
      const authorEmail = (plugin.claude?.author as { email?: unknown })?.email;
      if (typeof authorEmail === "string" && !isValidEmail(authorEmail)) {
        findings.push({
          rule: "R15",
          severity: "warn",
          file: relPath(ctx.root, plugin.claudePath),
          message: `author.email "${authorEmail}" is not a valid email address`,
          fixable: "none",
        });
      }
    }
    return findings;
  },
};
