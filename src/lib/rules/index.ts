import { r01 } from "./r01-unreadable-catalog.js";
import { r02 } from "./r02-plugin-root.js";
import { r03 } from "./r03-targets.js";
import { r04 } from "./r04-invalid-manifest.js";
import { r05 } from "./r05-frontmatter.js";
import { r06 } from "./r06-hook-executable.js";
import { r07 } from "./r07-ci.js";
import { r08 } from "./r08-catalog-drift.js";
import { r09 } from "./r09-orphan-entry.js";
import { r10 } from "./r10-source-path.js";
import { r11 } from "./r11-skill-name.js";
import { r12 } from "./r12-registries.js";
import { r13 } from "./r13-root-manifest.js";
import { r14 } from "./r14-portable-standard.js";
import { r15 } from "./r15-refused-fields.js";
import { r16 } from "./r16-doc-markers.js";
import { r17 } from "./r17-team-settings.js";
import type { Rule } from "./types.js";

/** Every rule, in execution order (each rule sees the previous fixes). */
export const RULES: Rule[] = [
  r01,
  r10,
  r02,
  r03,
  r04,
  r05,
  r06,
  r07,
  r08,
  r09,
  r11,
  r13,
  r14,
  r17,
  r15,
  r16,
  r12,
];

export const RULE_IDS = RULES.map((r) => r.id);
