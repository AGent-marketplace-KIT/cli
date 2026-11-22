import {
  FRONTMATTER_RE,
  MAX_SKILL_DESCRIPTION,
  parseFrontmatter,
  skillFiles,
} from "../plugin-checks.js";
import { relPath } from "./context.js";
import type { Finding, Rule } from "./types.js";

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

/**
 * R11 — Agent Skills rules: the frontmatter `name` must equal the skill
 * directory (with `--unsafe` it is aligned on the directory, which changes the
 * invocation name); `description` must exist and be at most 1 024 characters
 * (reported).
 */
export const r11: Rule = {
  id: "R11",
  title: "Skill name and description",
  detect(ctx) {
    const findings: Finding[] = [];
    for (const plugin of ctx.plugins) {
      for (const [dirName, abs] of skillFiles(plugin.dir, ctx.fs)) {
        const fm = parseFrontmatter(ctx.fs.readText(abs));
        if (fm.status !== "ok") continue; // R05 or no frontmatter
        const file = relPath(ctx.root, abs);
        const { name, description } = fm.data;
        if (name !== dirName) {
          findings.push({
            rule: "R11",
            severity: "warn",
            file,
            message: `name ${name === undefined ? "is missing" : `"${String(name)}"`} but the directory is "${dirName}"; --unsafe sets it to "${dirName}" (this changes the skill's invocation name)`,
            fixable: "unsafe",
            before: name === undefined ? undefined : String(name),
            after: dirName,
            data: { path: abs, name: dirName },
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
      }
    }
    return findings;
  },
  fix(ctx, finding) {
    const { path: abs, name } = finding.data as { path: string; name: string };
    ctx.fs.write(abs, setFrontmatterName(ctx.fs.readText(abs), name));
  },
};
