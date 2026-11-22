import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Read access to plugin files. The checks and generators read through it so
 * that `agmk repair` can run them over an in-memory overlay (VirtualFs) that
 * already contains the corrections of the previous rules.
 */
export interface FileIO {
  exists(abs: string): boolean;
  isDirectory(abs: string): boolean;
  /** UTF-8 content; throws (ENOENT) when the file does not exist. */
  readText(abs: string): string;
  /** Entries directly under `abs`, sorted by name; empty when not a dir. */
  list(abs: string): { name: string; dir: boolean }[];
  /** Which executable bits a file lacks (disk, git index). */
  missingExecBits(abs: string): { disk: boolean; index: boolean };
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/**
 * Mode of a file in the git index ("100755", "100644"), or undefined when the
 * file is not tracked or git is unavailable.
 */
export function gitIndexMode(file: string): string | undefined {
  try {
    const out = execFileSync(
      "git",
      ["ls-files", "-s", "--", path.basename(file)],
      { cwd: path.dirname(file), stdio: ["ignore", "pipe", "ignore"] },
    ).toString();
    return out.split(/\s+/)[0] || undefined;
  } catch {
    return undefined;
  }
}

export const nodeIO: FileIO = {
  exists: (abs) => fs.existsSync(abs),
  isDirectory: (abs) => {
    try {
      return fs.statSync(abs).isDirectory();
    } catch {
      return false;
    }
  },
  readText: (abs) => fs.readFileSync(abs, "utf8"),
  list: (abs) => {
    try {
      return fs
        .readdirSync(abs, { withFileTypes: true })
        .map((d) => ({ name: d.name, dir: d.isDirectory() }))
        .sort(byName);
    } catch {
      return [];
    }
  },
  missingExecBits: (abs) => {
    const disk =
      process.platform !== "win32" && (fs.statSync(abs).mode & 0o111) === 0;
    const mode = gitIndexMode(abs);
    return { disk, index: mode !== undefined && mode !== "100755" };
  },
};

/**
 * An overlay over the real filesystem: writes and chmods are kept in memory
 * (and read back by every later read) until `flush`. Files are never deleted.
 */
export class VirtualFs implements FileIO {
  private readonly writes = new Map<string, string>();
  private readonly chmods = new Set<string>();

  exists(abs: string): boolean {
    return this.writes.has(abs) || this.isDirectory(abs) || nodeIO.exists(abs);
  }

  isDirectory(abs: string): boolean {
    const prefix = abs.endsWith(path.sep) ? abs : `${abs}${path.sep}`;
    for (const file of this.writes.keys()) {
      if (file.startsWith(prefix)) return true;
    }
    return nodeIO.isDirectory(abs);
  }

  readText(abs: string): string {
    const pending = this.writes.get(abs);
    return pending ?? nodeIO.readText(abs);
  }

  list(abs: string): { name: string; dir: boolean }[] {
    const entries = new Map<string, boolean>();
    for (const e of nodeIO.list(abs)) entries.set(e.name, e.dir);
    const prefix = abs.endsWith(path.sep) ? abs : `${abs}${path.sep}`;
    for (const file of this.writes.keys()) {
      if (!file.startsWith(prefix)) continue;
      const rest = file.slice(prefix.length).split(path.sep);
      const name = rest[0] as string;
      entries.set(name, rest.length > 1 || entries.get(name) === true);
    }
    return [...entries].map(([name, dir]) => ({ name, dir })).sort(byName);
  }

  missingExecBits(abs: string): { disk: boolean; index: boolean } {
    if (this.chmods.has(abs)) return { disk: false, index: false };
    return nodeIO.missingExecBits(abs);
  }

  /** Stage a write; staging the on-disk content again cancels it. */
  write(abs: string, content: string): void {
    let disk: string | undefined;
    try {
      disk = nodeIO.readText(abs);
    } catch {
      disk = undefined;
    }
    if (disk === content) this.writes.delete(abs);
    else this.writes.set(abs, content);
  }

  /** Stage `chmod 755` (and the git index mode when the file is tracked). */
  makeExecutable(abs: string): void {
    this.chmods.add(abs);
  }

  /** Files whose content changes, sorted. */
  pendingWrites(): [string, string][] {
    return [...this.writes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }

  pendingChmods(): string[] {
    return [...this.chmods].sort();
  }

  hasPending(): boolean {
    return this.writes.size > 0 || this.chmods.size > 0;
  }
}

/** Write a file atomically: temporary file in the same directory, then rename. */
export function writeFileAtomic(abs: string, content: string): void {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = path.join(
    path.dirname(abs),
    `.${path.basename(abs)}.agmk-${process.pid}.tmp`,
  );
  fs.writeFileSync(tmp, content);
  try {
    const mode = fs.statSync(abs).mode;
    fs.chmodSync(tmp, mode & 0o7777);
  } catch {
    // new file: default mode
  }
  fs.renameSync(tmp, abs);
}

/** Indentation of a JSON text (first indented line); 2 spaces by default. */
export function detectIndent(text: string): string | number {
  const m = text.match(/^[{[][^\n]*\n([ \t]+)\S/);
  if (!m) return 2;
  const indent = m[1] as string;
  return indent.includes("\t") ? "\t" : indent.length;
}

/**
 * Serialize `data` like `original`: same indentation (2 spaces by default),
 * key order as in `data` (JSON.parse keeps it), and a final newline.
 */
export function stringifyLike(data: unknown, original?: string): string {
  const indent = original === undefined ? 2 : detectIndent(original);
  return `${JSON.stringify(data, null, indent)}\n`;
}
