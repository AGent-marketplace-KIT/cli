import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Root of the installed package (works from dist/ after build). */
export function packageRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // dist/index.js -> package root is one level up; src/lib -> two levels up.
  let dir = here;
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    dir = path.dirname(dir);
  }
  throw new Error("Unable to locate package root");
}

export function templatesDir(): string {
  return path.join(packageRoot(), "templates");
}

/** Exact version of the running agmk package (from its package.json). */
export function agmkVersion(): string {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(packageRoot(), "package.json"), "utf8"),
  ) as { version: string };
  return pkg.version;
}

export type TemplateVars = Record<string, string>;

/** Replace {{key}} placeholders. Unknown keys are left untouched. */
export function renderTemplate(content: string, vars: TemplateVars): string {
  return content.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (match, key: string) =>
    key in vars ? (vars[key] as string) : match,
  );
}

/**
 * Recursively copy a template directory, rendering placeholders in both
 * file contents and file/directory names. Files ending in `.tpl` are
 * rendered and the suffix stripped; everything else is copied verbatim.
 * Shell scripts (`*.sh`) are always made executable, even when the source lost
 * its mode bits (npm tarball, Windows checkout, filesystem without modes).
 */
export function copyTemplateDir(
  srcDir: string,
  destDir: string,
  vars: TemplateVars,
): string[] {
  const written: string[] = [];
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const renderedName = renderTemplate(entry.name, vars);
    const srcPath = path.join(srcDir, entry.name);
    if (entry.isDirectory()) {
      written.push(
        ...copyTemplateDir(srcPath, path.join(destDir, renderedName), vars),
      );
    } else if (renderedName.endsWith(".tpl")) {
      const destPath = path.join(destDir, renderedName.slice(0, -4));
      const content = renderTemplate(fs.readFileSync(srcPath, "utf8"), vars);
      fs.writeFileSync(destPath, content, { mode: fs.statSync(srcPath).mode });
      ensureExecutableScript(destPath);
      written.push(destPath);
    } else {
      const destPath = path.join(destDir, renderedName);
      fs.copyFileSync(srcPath, destPath);
      fs.chmodSync(destPath, fs.statSync(srcPath).mode);
      ensureExecutableScript(destPath);
      written.push(destPath);
    }
  }
  return written;
}

function ensureExecutableScript(destPath: string): void {
  if (destPath.endsWith(".sh")) fs.chmodSync(destPath, 0o755);
}

/** An error whose message is meant for the user as-is (no stack trace). */
export class UserError extends Error {
  override name = "UserError";
}

/** Path shown to the user: relative to the cwd when inside it. */
export function displayPath(file: string): string {
  const rel = path.relative(process.cwd(), file);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : file;
}

/** A JSON file that does not parse, with the position of the first error. */
export class JsonFileError extends UserError {
  override name = "JsonFileError";
  constructor(
    readonly file: string,
    readonly reason: string,
    readonly line?: number,
    readonly column?: number,
  ) {
    super(
      `${displayPath(file)}: invalid JSON${line !== undefined ? ` at line ${line}, column ${column}` : ""} (${reason})`,
    );
  }
}

/** 1-based line and column of a 0-based offset in `text`. */
function lineColumn(text: string, offset: number): [number, number] {
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  const column = offset - before.lastIndexOf("\n");
  return [line, column];
}

class JsonScanError extends Error {
  constructor(readonly offset: number) {
    super(`JSON syntax error at offset ${offset}`);
  }
}

/**
 * Offset of the first JSON syntax error in `text` (undefined when valid). Used
 * when V8's message carries no position ("Unexpected token 'x', … is not valid
 * JSON").
 */
export function jsonErrorOffset(text: string): number | undefined {
  let i = 0;
  const fail = (): never => {
    throw new JsonScanError(i);
  };
  const ws = (): void => {
    while (i < text.length && " \t\n\r".includes(text[i] as string)) i++;
  };
  const string = (): void => {
    i++; // opening quote
    while (i < text.length) {
      const ch = text[i] as string;
      if (ch === '"') {
        i++;
        return;
      }
      if (ch === "\\") {
        const next = text[i + 1];
        if (next !== undefined && '"\\/bfnrt'.includes(next)) {
          i += 2;
          continue;
        }
        if (next === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
          i += 6;
          continue;
        }
        i++;
        fail();
      }
      if (ch < " ") fail();
      i++;
    }
    fail();
  };
  const value = (): void => {
    ws();
    const ch = text[i];
    if (ch === "{") {
      i++;
      ws();
      if (text[i] === "}") {
        i++;
        return;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail();
        string();
        ws();
        if (text[i] !== ":") fail();
        i++;
        value();
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return;
        }
        fail();
      }
    }
    if (ch === "[") {
      i++;
      ws();
      if (text[i] === "]") {
        i++;
        return;
      }
      for (;;) {
        value();
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return;
        }
        fail();
      }
    }
    if (ch === '"') {
      string();
      return;
    }
    const literal = text
      .slice(i)
      .match(
        /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/,
      );
    if (literal) {
      i += literal[0].length;
      return;
    }
    fail();
  };
  try {
    value();
    ws();
    if (i < text.length) fail();
    return undefined;
  } catch (err) {
    if (err instanceof JsonScanError) return err.offset;
    throw err;
  }
}

/** Turn a JSON.parse SyntaxError into a JsonFileError with a position. */
function jsonFileError(
  file: string,
  text: string,
  err: unknown,
): JsonFileError {
  const message = (err as Error).message ?? String(err);
  const reason =
    message
      .replace(/ in JSON at position \d+.*$/, "")
      .replace(/, ".*" is not valid JSON$/s, "")
      .trim() || message;
  const lc = message.match(/\(line (\d+) column (\d+)\)/);
  if (lc) return new JsonFileError(file, reason, Number(lc[1]), Number(lc[2]));
  const pos = message.match(/at position (\d+)/);
  if (pos) {
    const [line, column] = lineColumn(text, Number(pos[1]));
    return new JsonFileError(file, reason, line, column);
  }
  if (/Unexpected end of JSON input/.test(message)) {
    const [line, column] = lineColumn(text, text.length);
    return new JsonFileError(file, reason, line, column);
  }
  const offset = jsonErrorOffset(text);
  if (offset !== undefined) {
    const [line, column] = lineColumn(text, offset);
    return new JsonFileError(file, reason, line, column);
  }
  return new JsonFileError(file, reason);
}

/** Parse JSON text read from `file`; throws a JsonFileError on bad syntax. */
export function parseJson<T>(text: string, file: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    throw jsonFileError(file, text, err);
  }
}

/**
 * Read and parse a JSON file. A syntax error is reported as a JsonFileError
 * (path, line, column) instead of a bare SyntaxError.
 */
export function readJson<T>(filePath: string): T {
  return parseJson<T>(fs.readFileSync(filePath, "utf8"), filePath);
}

export function writeJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

/**
 * Write `content` only when it differs from what is on disk. Returns true when
 * the file was (re)written.
 */
export function writeFileIfChanged(filePath: string, content: string): boolean {
  try {
    if (fs.readFileSync(filePath, "utf8") === content) return false;
  } catch {
    // missing or unreadable: write it
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return true;
}

/** writeJson, but only when the serialized content changes. */
export function writeJsonIfChanged(filePath: string, data: unknown): boolean {
  return writeFileIfChanged(filePath, `${JSON.stringify(data, null, 2)}\n`);
}
