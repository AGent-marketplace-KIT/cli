import { execFileSync } from "node:child_process";
import * as p from "@clack/prompts";
import { AP_VERSION } from "../lib/agent-plugins.js";
import { agmkVersion } from "../lib/fsutils.js";
import { findMarketplaceRoot } from "../lib/marketplace.js";
import {
  type Action,
  detectAll,
  flush,
  notHeld,
  type RepairReport,
  type ReportedFinding,
  runRules,
  selectRules,
} from "../lib/repair.js";
import { RULE_IDS } from "../lib/rules/index.js";
import type { RepairOptions } from "../lib/rules/types.js";
import { VirtualFs } from "../lib/vfs.js";
import { collectValidation, formatFinding } from "./validate.js";

export interface RepairCommandOptions {
  apply?: boolean;
  check?: boolean;
  json?: boolean;
  only?: string;
  skip?: string;
  unsafe?: boolean;
  spec?: string;
  force?: boolean;
}

const SYMBOLS: Record<Action, string> = {
  fixed: "✔",
  planned: "→",
  skipped: "○",
  manual: "✗",
};

function git(root: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", args, {
      cwd: root,
      stdio: ["ignore", "pipe", "ignore"],
    }).toString();
  } catch {
    return undefined;
  }
}

function insideGit(root: string): boolean {
  return git(root, ["rev-parse", "--is-inside-work-tree"])?.trim() === "true";
}

function splitIds(raw: string | undefined): string[] | undefined {
  return raw
    ?.split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

function printFindings(findings: ReportedFinding[]): void {
  if (findings.length === 0) return;
  const lines = findings.map(
    (f) =>
      `${SYMBOLS[f.action]} ${f.action.padEnd(7)} ${formatFinding(f, { hint: false })}`,
  );
  p.log.message(lines.join("\n"));
}

function report(findings: ReportedFinding[], remaining: number): RepairReport {
  return {
    version: 1,
    findings,
    summary: {
      fixed: findings.filter((f) => f.action === "fixed").length,
      remaining,
    },
  };
}

function printJson(value: RepairReport): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/**
 * `agmk repair`: detect the known problems of a marketplace and correct them
 * with deterministic rules (no network, no LLM; a second run changes nothing).
 * - no flag: diagnosis and plan, nothing written (exit 1 if anything is found);
 * - `--apply`: write the safe corrections (and the unsafe ones with
 *   `--unsafe`), then re-run the detection (exit 0 when nothing remains, 1
 *   when problems remain, 2 when a safe correction did not hold);
 * - `--check`: CI mode, everything `agmk validate` checks (exit 1 on errors).
 */
export async function repairCommand(
  startDir: string,
  opts: RepairCommandOptions = {},
): Promise<void> {
  const fail = (message: string) => {
    p.log.error(message);
    process.exitCode = 1;
  };
  const root = findMarketplaceRoot(startDir);
  if (!root) {
    return fail(
      "No .claude-plugin/marketplace.json found here or in any parent directory.",
    );
  }
  if (opts.apply && opts.check) {
    return fail("--apply and --check are mutually exclusive.");
  }
  if (opts.spec !== undefined && opts.spec !== AP_VERSION) {
    return fail(
      `Unsupported Agent Plugins version "${opts.spec}" for --spec (supported: ${AP_VERSION}).`,
    );
  }
  const only = splitIds(opts.only);
  const skip = splitIds(opts.skip);
  const unknown = [...(only ?? []), ...(skip ?? [])].filter(
    (id) => !RULE_IDS.includes(id),
  );
  if (unknown.length > 0) {
    return fail(
      `Unknown rule(s): ${unknown.join(", ")}. Rules: ${RULE_IDS.join(", ")}.`,
    );
  }
  const rules = selectRules(only, skip);
  const options: RepairOptions = {
    unsafe: opts.unsafe === true,
    spec: opts.spec,
    agmkVersion: agmkVersion(),
  };

  // --check: the CI gate, i.e. `agmk validate` (rules restricted if asked).
  if (opts.check) {
    const ids = new Set(rules.map((r) => r.id));
    const { findings, officialRan } = collectValidation(root);
    const kept = findings.filter(
      (f) => f.rule === "core" || f.rule === "claude" || ids.has(f.rule),
    );
    const errors = kept.filter((f) => f.severity === "error");
    if (opts.json) printJson(report(kept, kept.length));
    else {
      printFindings(kept);
      if (!officialRan) {
        p.log.info(
          "Claude Code CLI not found — skipped `claude plugin validate`.",
        );
      }
      if (errors.length > 0)
        p.log.error(
          `${errors.length} error(s), ${kept.length - errors.length} warning(s).`,
        );
      else p.log.success(`No error (${kept.length} warning(s)).`);
    }
    if (errors.length > 0) process.exitCode = 1;
    return;
  }

  const vfs = new VirtualFs();
  const findings = runRules(root, vfs, options, rules, true);

  if (!opts.apply) {
    if (opts.json) printJson(report(findings, findings.length));
    else {
      printFindings(findings);
      if (findings.length === 0) p.log.success("Nothing to repair.");
      else {
        const planned = findings.filter((f) => f.action === "planned").length;
        p.log.info(
          `${planned} correction(s) planned, ${findings.length - planned} to handle by hand or with --unsafe / --spec. Run \`agmk repair --apply\` to write them.`,
        );
      }
    }
    if (findings.length > 0) process.exitCode = 1;
    return;
  }

  // --apply: guards first, then one write per file.
  if (vfs.hasPending()) {
    const inGit = insideGit(root);
    if (!opts.force) {
      if (!inGit) {
        printFindings(findings);
        return fail(
          "Not a git repository: pass --force to apply anyway (the files changed are first copied to .agmk/backup/).",
        );
      }
      const dirty = git(root, ["status", "--porcelain", "--", "."]);
      if (dirty?.trim()) {
        printFindings(findings);
        return fail(
          "The working tree has uncommitted changes: commit or stash them so the repair can be reviewed as a diff, or pass --force.",
        );
      }
    }
    const result = flush(root, vfs, { backup: !inGit });
    for (const f of findings) if (f.action === "planned") f.action = "fixed";
    if (result.backupDir && !opts.json) {
      p.log.info(`Backup of the changed files: ${result.backupDir}`);
    }
  }

  const after = detectAll(root, options, rules);
  const failed = notHeld(findings, after);
  if (opts.json) printJson(report(findings, after.length));
  else {
    printFindings(findings);
    const fixed = findings.filter((f) => f.action === "fixed").length;
    const summary = `${fixed} fixed, ${after.length} to handle by hand`;
    if (after.length === 0) p.log.success(summary);
    else p.log.warn(summary);
    const stat =
      git(root, ["diff", "--stat", "HEAD", "--", "."]) ??
      git(root, ["diff", "--stat", "--", "."]);
    if (stat?.trim()) p.log.message(stat.trimEnd());
    if (failed.length > 0) {
      p.log.error(
        `A safe correction did not hold (bug in agmk, please report it):\n  ${failed.map((f) => formatFinding(f)).join("\n  ")}`,
      );
    }
  }
  process.exitCode = failed.length > 0 ? 2 : after.length > 0 ? 1 : 0;
}
