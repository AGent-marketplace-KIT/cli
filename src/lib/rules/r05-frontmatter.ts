import YAML from "yaml";
import { frontmatterFiles } from "../plugin-checks.js";
import { relPath } from "./context.js";
import type { Finding, Rule } from "./types.js";

export type FrontmatterRepair =
  | { status: "ok" | "no-frontmatter" | "fixed"; md: string }
  | { status: "manual"; reason: string; md: string };

const FM_RE = /^---\n([\s\S]*?)\n---(\n|$)/;

function parses(text: string): boolean {
  try {
    YAML.parse(text, { strict: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Line-level frontmatter repair (B4): only the `key: value` lines that fail
 * alone are rewritten — the value, without its outer quotes, becomes a
 * JSON string. Valid lines are kept verbatim (booleans, lists stay as they
 * are). Anything that is not a flat `key: value` frontmatter (lists, block
 * scalars, nested keys, comments) is left to the user. Ported from the tested
 * prototype (specs/repair-proto.mjs).
 */
export function repairFrontmatter(md: string): FrontmatterRepair {
  const m = md.match(FM_RE);
  if (!m) return { status: "no-frontmatter", md };
  const fm = m[1] as string;
  if (parses(fm)) return { status: "ok", md };
  const lines = fm.split("\n");
  for (const l of lines) {
    if (l.trim() === "") continue;
    if (!/^[A-Za-z0-9_-]+:( |$)/.test(l)) {
      return { status: "manual", reason: `non-flat line: ${l}`, md };
    }
    if (/^[A-Za-z0-9_-]+:\s*[|>][-+0-9]*\s*$/.test(l)) {
      return { status: "manual", reason: "block scalar", md };
    }
  }
  const out = lines.map((l) => {
    if (l.trim() === "" || parses(l)) return l;
    const i = l.indexOf(":");
    const key = l.slice(0, i);
    let raw = l.slice(i + 1).trim();
    // A template rendered raw text inside "…": strip the outer quotes once.
    if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"'))
      raw = raw.slice(1, -1);
    return `${key}: ${JSON.stringify(raw)}`;
  });
  const fixed = out.join("\n");
  if (!parses(fixed)) {
    return { status: "manual", reason: "still invalid after repair", md };
  }
  // Function replacer: `$&` or `$1` in the text must not be interpreted.
  return { status: "fixed", md: md.replace(fm, () => fixed) };
}

/**
 * R05 — skill, agent and command frontmatters that a strict YAML parser
 * rejects (B4).
 */
export const r05: Rule = {
  id: "R05",
  title: "YAML frontmatter",
  detect(ctx) {
    const findings: Finding[] = [];
    for (const plugin of ctx.plugins) {
      for (const abs of frontmatterFiles(plugin.dir, ctx.fs)) {
        const repaired = repairFrontmatter(ctx.fs.readText(abs));
        if (repaired.status === "ok" || repaired.status === "no-frontmatter")
          continue;
        const file = relPath(ctx.root, abs);
        findings.push(
          repaired.status === "fixed"
            ? {
                rule: "R05",
                severity: "error",
                file,
                message:
                  "frontmatter is not valid YAML — the failing values are re-quoted",
                fixable: "safe",
                data: { path: abs },
              }
            : {
                rule: "R05",
                severity: "error",
                file,
                message: `frontmatter is not valid YAML (${(repaired as { reason: string }).reason}): fix it by hand`,
                fixable: "none",
              },
        );
      }
    }
    return findings;
  },
  fix(ctx, finding) {
    const { path: abs } = finding.data as { path: string };
    const repaired = repairFrontmatter(ctx.fs.readText(abs));
    if (repaired.status === "fixed") ctx.fs.write(abs, repaired.md);
  },
};
