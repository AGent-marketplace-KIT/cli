import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadContext, relPath } from "./rules/context.js";
import { RULES } from "./rules/index.js";
import type {
  Finding,
  Fixable,
  RepairOptions,
  Rule,
  Severity,
} from "./rules/types.js";
import { gitIndexMode, VirtualFs, writeFileAtomic } from "./vfs.js";

export type Action = "fixed" | "planned" | "skipped" | "manual";

/** A finding as reported (`--json` format, version 1). */
export interface ReportedFinding {
  rule: string;
  severity: Severity;
  file: string;
  message: string;
  fixable: Fixable;
  action: Action;
  before?: string;
  after?: string;
}

export interface RepairReport {
  version: 1;
  findings: ReportedFinding[];
  summary: { fixed: number; remaining: number };
}

/** Rules restricted by `--only` / `--skip`, kept in execution order. */
export function selectRules(only?: string[], skip?: string[]): Rule[] {
  const norm = (ids?: string[]) =>
    ids?.map((id) => id.trim().toUpperCase()).filter(Boolean);
  const keep = norm(only);
  const drop = norm(skip) ?? [];
  return RULES.filter(
    (r) => (!keep || keep.includes(r.id)) && !drop.includes(r.id),
  );
}

function reported(f: Finding, action: Action): ReportedFinding {
  return {
    rule: f.rule,
    severity: f.severity,
    file: f.file,
    message: f.message,
    fixable: f.fixable,
    action,
    ...(f.before !== undefined ? { before: f.before } : {}),
    ...(f.after !== undefined ? { after: f.after } : {}),
  };
}

/**
 * Run `rules` in order over `vfs`. With `fix`, every allowed finding (safe, or
 * unsafe with `options.unsafe`) is corrected in `vfs` — nothing touches the
 * disk — and the context is reloaded so the next rules see the corrections.
 * Same input, same output.
 */
export function runRules(
  root: string,
  vfs: VirtualFs,
  options: RepairOptions,
  rules: Rule[],
  fix: boolean,
): ReportedFinding[] {
  let ctx = loadContext(root, vfs, options);
  const out: ReportedFinding[] = [];
  for (const rule of rules) {
    const findings = rule.detect(ctx);
    let staged = false;
    for (const f of findings) {
      const allowed =
        rule.fix !== undefined &&
        (f.fixable === "safe" || (f.fixable === "unsafe" && options.unsafe));
      if (f.fixable === "none" || !rule.fix) {
        out.push(reported(f, "manual"));
      } else if (!allowed) {
        out.push(reported(f, "skipped"));
      } else {
        if (fix) {
          rule.fix(ctx, f);
          staged = true;
        }
        out.push(reported(f, "planned"));
      }
    }
    if (staged) ctx = loadContext(root, vfs, options);
  }
  return out;
}

/** Basic ISO 8601 UTC timestamp, safe in file names (no colons). */
export function backupStamp(date = new Date()): string {
  return date
    .toISOString()
    .replace(/\.\d+Z$/, "Z")
    .replace(/[-:]/g, "");
}

export interface FlushResult {
  written: string[];
  chmodded: string[];
  backupDir?: string;
}

/** Ensure `.agmk/` is ignored (backups must not be committed). */
function stageGitignore(root: string, vfs: VirtualFs): void {
  const file = path.join(root, ".gitignore");
  let current = "";
  try {
    current = vfs.readText(file);
  } catch {
    current = "";
  }
  const lines = current.split(/\r?\n/).map((l) => l.trim());
  if (lines.includes(".agmk/") || lines.includes(".agmk")) return;
  const sep = current === "" || current.endsWith("\n") ? "" : "\n";
  vfs.write(file, `${current}${sep}.agmk/\n`);
}

/**
 * Write the staged corrections to disk: once per file, only when the content
 * changes, atomically (temporary file + rename). With `backup`, each existing
 * file is first copied to `.agmk/backup/<timestamp>/` and `.agmk/` is added to
 * `.gitignore`. Staged chmods become `chmod 755`, plus
 * `git update-index --chmod=+x` for tracked files.
 */
export function flush(
  root: string,
  vfs: VirtualFs,
  opts: { backup: boolean },
): FlushResult {
  const result: FlushResult = { written: [], chmodded: [] };
  if (!vfs.hasPending()) return result;
  if (opts.backup && vfs.pendingWrites().length > 0) stageGitignore(root, vfs);
  const writes = vfs.pendingWrites();
  if (opts.backup && writes.length > 0) {
    const dir = path.join(root, ".agmk", "backup", backupStamp());
    for (const [abs] of writes) {
      if (!fs.existsSync(abs)) continue;
      const dest = path.join(dir, path.relative(root, abs));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, fs.readFileSync(abs));
    }
    result.backupDir = dir;
  }
  for (const [abs, content] of writes) {
    writeFileAtomic(abs, content);
    result.written.push(relPath(root, abs));
  }
  for (const abs of vfs.pendingChmods()) {
    fs.chmodSync(abs, 0o755);
    if (gitIndexMode(abs) !== undefined) {
      execFileSync(
        "git",
        ["update-index", "--chmod=+x", "--", path.basename(abs)],
        { cwd: path.dirname(abs), stdio: "ignore" },
      );
    }
    result.chmodded.push(relPath(root, abs));
  }
  return result;
}

/** Findings of a fresh detection that a safe correction should have removed. */
export function notHeld(
  applied: ReportedFinding[],
  after: ReportedFinding[],
): ReportedFinding[] {
  const fixed = new Set(
    applied
      .filter((f) => f.action === "fixed" && f.fixable === "safe")
      .map((f) => `${f.rule}\u0000${f.file}`),
  );
  return after.filter(
    (f) => f.fixable === "safe" && fixed.has(`${f.rule}\u0000${f.file}`),
  );
}

/** Run the rules without correcting anything (validate, `repair --check`). */
export function detectAll(
  root: string,
  options: RepairOptions,
  rules: Rule[] = RULES,
): ReportedFinding[] {
  return runRules(root, new VirtualFs(), options, rules, false);
}
