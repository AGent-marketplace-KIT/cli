import { isAgentPluginsSchema } from "../agent-plugins.js";
import {
  FRONTMATTER_RE,
  MAX_SKILL_DESCRIPTION,
  parseFrontmatter,
  skillFiles,
} from "../plugin-checks.js";
import { relPath } from "./context.js";
import type { Finding, Rule, Severity } from "./types.js";

/** Frontmatter fields defined by the Agent Skills specification. */
export const AGENT_SKILLS_FIELDS = [
  "name",
  "description",
  "license",
  "allowed-tools",
  "metadata",
  "compatibility",
];

/** Agent Skills name: 1–64 lowercase letters, digits and single hyphens. */
export const SKILL_NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MAX_SKILL_NAME = 64;
export const MAX_SKILL_COMPATIBILITY = 500;

export function isValidSkillName(name: string): boolean {
  return SKILL_NAME_RE.test(name) && name.length <= MAX_SKILL_NAME;
}

/** Set `name:` in a frontmatter (replace the line, or add it first). */
export function setFrontmatterName(md: string, name: string): string {
  const m = md.match(FRONTMATTER_RE);
  if (!m) return md;
  const fm = m[1] as string;
  const lines = fm.split(/\r?\n/);
  const i = lines.findIndex((l) => /^name:( |$)/.test(l));
  if (i >= 0) lines[i] = `name: ${name}`;
  else lines.unshift(`name: ${name}`);
  return md.replace(fm, () => lines.join("\n"));
}

function isStringMap(v: unknown): boolean {
  return (
    !!v &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    Object.values(v).every((x) => typeof x === "string")
  );
}

/**
 * R11 — skills follow the Agent Skills specification:
 * - `name` is 1–64 lowercase letters, digits and single hyphens, and equals
 *   the skill directory (with `--unsafe` it is aligned on the directory, which
 *   changes the invocation name);
 * - `description` exists and is at most 1 024 characters (reported);
 * - in a portable plugin (Agent Plugins root manifest), whose clients skip a
 *   skill that does not conform: only the Agent Skills fields (`name`,
 *   `description`, `license`, `allowed-tools`, `metadata`, `compatibility`),
 *   with their types (`metadata` a map of strings, `compatibility` ≤ 500
 *   characters). Claude Code accepts more fields, so they are only checked in
 *   portable plugins.
 */
export const r11: Rule = {
  id: "R11",
  title: "Skill frontmatter (Agent Skills)",
  detect(ctx) {
    const findings: Finding[] = [];
    for (const plugin of ctx.plugins) {
      const portable = isAgentPluginsSchema(plugin.root?.$schema);
      // A non-conforming skill is skipped by Agent Plugins clients.
      const skillSeverity: Severity = portable ? "error" : "warn";
      const skipped = portable ? " (Agent Plugins clients skip the skill)" : "";
      for (const [dirName, abs] of skillFiles(plugin.dir, ctx.fs)) {
        const fm = parseFrontmatter(ctx.fs.readText(abs));
        const file = relPath(ctx.root, abs);
        if (fm.status === "error") continue; // R05
        if (fm.status === "none") {
          findings.push({
            rule: "R11",
            severity: "error",
            file,
            message:
              "SKILL.md has no frontmatter: a skill needs a name and a description",
            fixable: "none",
          });
          continue;
        }
        const { name, description } = fm.data;
        if (name !== dirName) {
          const dirValid = isValidSkillName(dirName);
          findings.push({
            rule: "R11",
            severity: skillSeverity,
            file,
            message: `name ${name === undefined ? "is missing" : `"${String(name)}"`} but the directory is "${dirName}"${skipped}${dirValid ? `; --unsafe sets it to "${dirName}" (this changes the skill's invocation name)` : `; "${dirName}" is not a valid skill name either: rename the directory and the name by hand`}`,
            fixable: dirValid ? "unsafe" : "none",
            before: name === undefined ? undefined : String(name),
            after: dirValid ? dirName : undefined,
            data: { path: abs, name: dirName },
          });
        } else if (!isValidSkillName(dirName)) {
          findings.push({
            rule: "R11",
            severity: skillSeverity,
            file,
            message: `name "${dirName}" must be 1–${MAX_SKILL_NAME} lowercase letters, digits and single hyphens${skipped}: rename the directory and the name by hand`,
            fixable: "none",
          });
        }
        if (typeof description !== "string" || description.trim() === "") {
          findings.push({
            rule: "R11",
            severity: "error",
            file,
            message: "description is missing: write one by hand",
            fixable: "none",
          });
        } else if (description.length > MAX_SKILL_DESCRIPTION) {
          findings.push({
            rule: "R11",
            severity: "error",
            file,
            message: `description is ${description.length} characters long (max ${MAX_SKILL_DESCRIPTION}): shorten it by hand`,
            fixable: "none",
          });
        }
        if (!portable) continue;
        const problems: string[] = [];
        const extra = Object.keys(fm.data).filter(
          (k) => !AGENT_SKILLS_FIELDS.includes(k),
        );
        if (extra.length > 0) {
          problems.push(
            `fields ${extra.map((k) => `"${k}"`).join(", ")} are not Agent Skills fields`,
          );
        }
        const { license, compatibility, metadata } = fm.data;
        const allowedTools = fm.data["allowed-tools"];
        if (license !== undefined && typeof license !== "string")
          problems.push('"license" must be a string');
        if (
          compatibility !== undefined &&
          (typeof compatibility !== "string" ||
            compatibility.length === 0 ||
            compatibility.length > MAX_SKILL_COMPATIBILITY)
        )
          problems.push(
            `"compatibility" must be a string of 1–${MAX_SKILL_COMPATIBILITY} characters`,
          );
        if (metadata !== undefined && !isStringMap(metadata))
          problems.push('"metadata" must be a map of string values');
        if (allowedTools !== undefined && typeof allowedTools !== "string")
          problems.push(
            '"allowed-tools" must be a space-separated string of tools',
          );
        for (const problem of problems) {
          findings.push({
            rule: "R11",
            severity: "error",
            file,
            message: `${problem}${skipped}: fix it by hand (Claude Code-only fields belong in non-portable plugins)`,
            fixable: "none",
          });
        }
      }
    }
    return findings;
  },
  fix(ctx, finding) {
    const { path: abs, name } = finding.data as { path: string; name: string };
    ctx.fs.write(abs, setFrontmatterName(ctx.fs.readText(abs), name));
  },
};
