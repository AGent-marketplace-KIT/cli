import path from "node:path";
import { stageJson } from "./helpers.js";
import type { Finding, RepairContext, Rule } from "./types.js";

/** Settings files that may hold an `extraKnownMarketplaces` block. */
const SETTINGS_FILES = [
  "examples/team-settings.json",
  ".claude/settings.json",
  ".github/copilot/settings.json",
];

/**
 * A `url` marketplace source that is in fact a git repository: for Claude
 * Code `url` is a direct link to a marketplace.json file.
 */
export function isRepositoryUrl(url: string): boolean {
  if (/\.json(?:[?#].*)?$/.test(url)) return false;
  return (
    /\.git\/?$/.test(url) ||
    url.includes("/_git/") ||
    /^https?:\/\/(?:www\.)?(?:github\.com|gitlab\.com)\/[^/]+\/[^/]+/.test(url)
  );
}

/** Marketplace names whose source should be `git`, in a settings object. */
function wrongSources(data: unknown): string[] {
  const known = (data as { extraKnownMarketplaces?: unknown })
    ?.extraKnownMarketplaces;
  if (!known || typeof known !== "object") return [];
  const names: string[] = [];
  for (const [name, value] of Object.entries(known)) {
    const source = (value as { source?: { source?: unknown; url?: unknown } })
      ?.source;
    if (
      source?.source === "url" &&
      typeof source.url === "string" &&
      isRepositoryUrl(source.url)
    )
      names.push(name);
  }
  return names;
}

/** `"source": "url", "url": "<repo>"` as rendered in the generated README. */
const README_SOURCE = /("source":\s*)"url"(,\s*"url":\s*"([^"]+)")/g;

function readmeFix(text: string): string {
  return text.replace(README_SOURCE, (all, head, tail, url) =>
    isRepositoryUrl(url) ? `${head}"git"${tail}` : all,
  );
}

function settingsFindings(ctx: RepairContext): Finding[] {
  const findings: Finding[] = [];
  for (const rel of SETTINGS_FILES) {
    const abs = path.join(ctx.root, rel);
    if (!ctx.fs.exists(abs)) continue;
    let data: unknown;
    try {
      data = JSON.parse(ctx.fs.readText(abs));
    } catch {
      continue;
    }
    const names = wrongSources(data);
    if (names.length === 0) continue;
    findings.push({
      rule: "R17",
      severity: "error",
      file: rel,
      message: `extraKnownMarketplaces ${names.map((n) => `"${n}"`).join(", ")}: a git repository is a "git" source ("url" means a direct link to marketplace.json)`,
      fixable: "safe",
      before: '"source": "url"',
      after: '"source": "git"',
      data: { path: abs, kind: "json" },
    });
  }
  const readme = path.join(ctx.root, "README.md");
  if (ctx.fs.exists(readme)) {
    const text = ctx.fs.readText(readme);
    if (text.includes("extraKnownMarketplaces") && readmeFix(text) !== text) {
      findings.push({
        rule: "R17",
        severity: "error",
        file: "README.md",
        message:
          'team-settings block: a git repository is a "git" source ("url" means a direct link to marketplace.json)',
        fixable: "safe",
        before: '"source": "url"',
        after: '"source": "git"',
        data: { path: readme, kind: "readme" },
      });
    }
  }
  return findings;
}

/**
 * R17 — team settings written by agmk ≤ 0.10.0 for forges other than GitHub
 * (B15) use `"source": "url"` for a git repository. Replaced by `"git"`; the
 * URL is kept.
 */
export const r17: Rule = {
  id: "R17",
  title: "Team settings source",
  detect: settingsFindings,
  fix(ctx, finding) {
    const { path: abs, kind } = finding.data as {
      path: string;
      kind: "json" | "readme";
    };
    const text = ctx.fs.readText(abs);
    if (kind === "readme") {
      ctx.fs.write(abs, readmeFix(text));
      return;
    }
    const data = JSON.parse(text) as {
      extraKnownMarketplaces: Record<string, { source: { source: string } }>;
    };
    for (const name of wrongSources(data)) {
      const entry = data.extraKnownMarketplaces[name];
      if (entry) entry.source.source = "git";
    }
    stageJson(ctx, abs, data);
  },
};
