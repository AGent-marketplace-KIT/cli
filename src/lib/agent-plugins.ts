import fs from "node:fs";
import path from "node:path";
import Ajv2020, {
  type ErrorObject,
  type ValidateFunction,
} from "ajv/dist/2020.js";
import { packageRoot, writeJsonIfChanged } from "./fsutils.js";
import type { PluginManifest } from "./marketplace.js";
import { type FileIO, nodeIO } from "./vfs.js";

/**
 * Agent Plugins (https://github.com/agentplugins/agent-plugins-spec): the
 * portable plugin format read by Copilot, Cursor, Codex, VS Code, Kiro… from a
 * `plugin.json` at the plugin root (and `mcp.json` for MCP servers).
 *
 * agmk keeps `.claude-plugin/plugin.json` as the source of truth (Claude Code
 * ignores the root manifest) and maintains the root `plugin.json` as a mirror,
 * only for "portable" plugins (see `isPortable`).
 */
export const AP_VERSION = "1.0.0";
export const AP_SCHEMA_PREFIX = "https://agent-plugins.org/schemas/";
export const AP_PLUGIN_SCHEMA = `${AP_SCHEMA_PREFIX}${AP_VERSION}/plugin.schema.json`;
export const AP_MCP_SCHEMA = `${AP_SCHEMA_PREFIX}${AP_VERSION}/mcp.schema.json`;

/** Root manifest file name (Agent Plugins §5.1). */
export const ROOT_MANIFEST_FILE = "plugin.json";
/** Agent Plugins MCP configuration (§7.2.1); Claude Code reads `.mcp.json`. */
export const AP_MCP_FILE = "mcp.json";

export function rootManifestPath(pluginDir: string): string {
  return path.join(pluginDir, ROOT_MANIFEST_FILE);
}

/** True when `$schema` names an Agent Plugins schema (any version). */
export function isAgentPluginsSchema(schema: unknown): boolean {
  return typeof schema === "string" && schema.startsWith(AP_SCHEMA_PREFIX);
}

/** Agent Plugins version named by a `$schema` URL, e.g. "1.0.0". */
export function agentPluginsVersion(schema: unknown): string | undefined {
  if (!isAgentPluginsSchema(schema)) return undefined;
  return (schema as string).slice(AP_SCHEMA_PREFIX.length).split("/")[0];
}

/** The root `plugin.json` as raw data, or undefined if absent/unreadable. */
export function readRootManifest(
  pluginDir: string,
  io: FileIO = nodeIO,
): Record<string, unknown> | undefined {
  try {
    const data = JSON.parse(
      io.readText(rootManifestPath(pluginDir)),
    ) as unknown;
    return data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * True when the plugin has a root `plugin.json` declaring an Agent Plugins
 * `$schema`. An unreadable file counts as absent here (validate reports it).
 */
export function hasAgentPluginsManifest(
  pluginDir: string,
  io: FileIO = nodeIO,
): boolean {
  return isAgentPluginsSchema(readRootManifest(pluginDir, io)?.$schema);
}

/** Directories and files that make a plugin non-portable. */
const NON_PORTABLE_PATHS = [
  "commands",
  "agents",
  "hooks",
  ".lsp.json",
  "output-styles",
];

/** Claude manifest fields that declare non-portable components. */
const NON_PORTABLE_FIELDS = [
  "commands",
  "agents",
  "hooks",
  "lspServers",
  "outputStyles",
  "userConfig",
  "channels",
];

/**
 * Why a plugin is not portable, or an empty list when it is. Copilot gives a
 * root Agent Plugins `plugin.json` priority over `.claude-plugin/plugin.json`
 * and then loads only `skills/` and `mcp.json`: adding a root manifest to a
 * plugin with commands, agents or hooks would make them disappear there.
 */
export function nonPortableReasons(
  pluginDir: string,
  claudeManifest: PluginManifest | undefined,
  io: FileIO = nodeIO,
): string[] {
  const reasons: string[] = [];
  for (const rel of NON_PORTABLE_PATHS) {
    if (io.exists(path.join(pluginDir, rel))) reasons.push(rel);
  }
  for (const field of NON_PORTABLE_FIELDS) {
    if (claudeManifest?.[field] !== undefined) reasons.push(`"${field}"`);
  }
  if (typeof claudeManifest?.mcpServers === "string") {
    reasons.push('"mcpServers" (path)');
  }
  // Agent Plugins only discovers skills in the fixed `skills/` directory.
  const skills = claudeManifest?.skills;
  if (
    skills !== undefined &&
    !(typeof skills === "string" && /^\.\/skills\/?$/.test(skills))
  ) {
    reasons.push('"skills" (custom path)');
  }
  return reasons;
}

export function isPortable(
  pluginDir: string,
  claudeManifest: PluginManifest | undefined,
  io: FileIO = nodeIO,
): boolean {
  return nonPortableReasons(pluginDir, claudeManifest, io).length === 0;
}

/**
 * The root Agent Plugins `plugin.json` mirroring a Claude manifest. The schema
 * is closed (§5.2): only the portable metadata fields are kept, `author` only
 * with its `name`/`email`/`url` strings, and values of the wrong type are
 * dropped. `extensions` (client data, not in the Claude manifest) is carried
 * over from the existing root manifest when given.
 */
export function buildRootManifest(
  claude: PluginManifest,
  existingExtensions?: unknown,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    $schema: AP_PLUGIN_SCHEMA,
    name: claude.name,
  };
  for (const key of ["version", "description"] as const) {
    if (typeof claude[key] === "string") out[key] = claude[key];
  }
  const author = claude.author as Record<string, unknown> | undefined;
  if (author && typeof author === "object") {
    const a: Record<string, string> = {};
    for (const key of ["name", "email", "url"]) {
      if (typeof author[key] === "string") a[key] = author[key] as string;
    }
    if (Object.keys(a).length > 0) out.author = a;
  }
  for (const key of ["homepage", "repository", "license"] as const) {
    if (typeof claude[key] === "string") out[key] = claude[key];
  }
  if (
    Array.isArray(claude.keywords) &&
    claude.keywords.every((k) => typeof k === "string")
  ) {
    out.keywords = claude.keywords;
  }
  if (
    existingExtensions &&
    typeof existingExtensions === "object" &&
    !Array.isArray(existingExtensions)
  ) {
    out.extensions = existingExtensions;
  }
  return out;
}

/**
 * Refresh an existing Agent Plugins 1.0.0 root manifest from the Claude
 * manifest (the source of truth), keeping its `extensions`. Never creates the
 * file, and leaves other `$schema` versions alone. Returns true if written.
 */
export function syncRootManifest(
  pluginDir: string,
  claude: PluginManifest,
): boolean {
  const existing = readRootManifest(pluginDir);
  if (!existing || existing.$schema !== AP_PLUGIN_SCHEMA) return false;
  return writeJsonIfChanged(
    rootManifestPath(pluginDir),
    buildRootManifest(claude, existing.extensions),
  );
}

/** A Claude manifest derived from a root Agent Plugins manifest. */
export function claudeManifestFromRoot(
  root: Record<string, unknown>,
): PluginManifest {
  const { $schema: _schema, extensions: _extensions, ...rest } = root;
  return rest as PluginManifest;
}

export type McpConversion =
  | { status: "fixed"; json: Record<string, unknown> }
  | { status: "manual"; reason: string };

interface ClaudeMcpServer {
  type?: unknown;
  command?: unknown;
  args?: unknown;
  env?: unknown;
  cwd?: unknown;
  url?: unknown;
  headers?: unknown;
  [key: string]: unknown;
}

// Literal placeholder names (not template strings).
// biome-ignore lint/suspicious/noTemplateCurlyInString: placeholder name
const CLAUDE_ROOT = "${CLAUDE_PLUGIN_ROOT}";
// biome-ignore lint/suspicious/noTemplateCurlyInString: placeholder name
const CLAUDE_DATA = "${CLAUDE_PLUGIN_DATA}";
// biome-ignore lint/suspicious/noTemplateCurlyInString: placeholder name
const AP_ROOT = "${PLUGIN_ROOT}";
// biome-ignore lint/suspicious/noTemplateCurlyInString: placeholder name
const AP_DATA = "${PLUGIN_DATA}";
const CLAUDE_ROOT_SLASH = `${CLAUDE_ROOT}/`;
const SERVER_KEYS = new Set([
  "type",
  "command",
  "args",
  "env",
  "cwd",
  "url",
  "headers",
]);

/** True when a POSIX-ish relative path climbs above its starting directory. */
export function escapesRoot(rel: string): boolean {
  let depth = 0;
  for (const part of rel.split(/[\\/]/)) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      depth--;
      if (depth < 0) return true;
    } else depth++;
  }
  return false;
}

/** `localhost`, an IPv4 loopback literal (127.0.0.0/8) or `::1`. */
export function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    hostname === "[::1]" ||
    hostname === "::1"
  );
}

/**
 * Names of headers and environment variables that usually carry credentials.
 * The spec forbids secrets in `headers` and `env` (visible package data).
 */
const SECRET_NAME_RE =
  /(authorization|cookie|passw(or)?d|secret|token|api[-_]?key|private[-_]?key|credential)/i;

export function isSecretName(name: string): boolean {
  return SECRET_NAME_RE.test(name);
}

/** RFC 9110 field name: a token (§7.2.1 requires valid HTTP header fields). */
const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** RFC 9110 field value: no control characters other than a tab. */
const HEADER_VALUE_BAD_RE = /[^\t\x20-\x7e\x80-\xff]/;

/** Why a configured HTTP header is not a valid header field, or undefined. */
function headerProblem(name: string, value: string): string | undefined {
  if (!HEADER_NAME_RE.test(name)) {
    return `header name ${JSON.stringify(name)} is not a valid HTTP field name`;
  }
  if (HEADER_VALUE_BAD_RE.test(value)) {
    return `header "${name}" has a value with characters HTTP does not allow (line breaks, control characters)`;
  }
  return undefined;
}

/** Why a `cwd` value is not valid (§7.2.1), or undefined. */
function cwdProblem(cwd: string): string | undefined {
  for (const prefix of ["./", `${AP_ROOT}/`, `${AP_DATA}/`]) {
    if (cwd.startsWith(prefix)) {
      return escapesRoot(cwd.slice(prefix.length))
        ? `cwd "${cwd}" leaves its root directory`
        : undefined;
    }
  }
  if (cwd === AP_ROOT || cwd === AP_DATA) return undefined;
  return `cwd "${cwd}" is not plugin-relative (./, \${PLUGIN_ROOT} or \${PLUGIN_DATA})`;
}

/** Why a stdio `command` is not valid (§7.2.1), or undefined. */
function commandProblem(command: string): string | undefined {
  if (command === "" || /\s/.test(command) || command.includes("${")) {
    return `command "${command}" is not a single executable token (no spaces, no placeholders)`;
  }
  if (command.startsWith("./")) {
    return escapesRoot(command.slice(2))
      ? `command "${command}" leaves the plugin root`
      : undefined;
  }
  if (/[\\/]/.test(command)) {
    return `command "${command}" must be a bare executable name or a plugin-relative path starting with ./`;
  }
  return undefined;
}

/** Why a remote MCP `url` is not valid (§7.2.1), or undefined. */
function urlProblem(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `url "${raw}" is not an absolute URL`;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return `url "${raw}" must be http or https`;
  }
  if (url.username || url.password) {
    return `url "${raw}" must not contain user information`;
  }
  if (raw.includes("#")) return `url "${raw}" must not contain a fragment`;
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    return `url "${raw}" must use https (http is allowed for loopback hosts only)`;
  }
  return undefined;
}

function substitute(s: string): string {
  return s.replaceAll(CLAUDE_ROOT, AP_ROOT).replaceAll(CLAUDE_DATA, AP_DATA);
}

/** A `${VAR}` other than the two plugin placeholders (no portable equivalent). */
function hasForeignVariable(s: string): boolean {
  return /\$\{(?!CLAUDE_PLUGIN_ROOT\}|CLAUDE_PLUGIN_DATA\})[^}]*\}/.test(s);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

function isStringRecord(v: unknown): v is Record<string, string> {
  return (
    !!v &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    Object.values(v).every((x) => typeof x === "string")
  );
}

/**
 * Convert a Claude `.mcp.json` into an Agent Plugins 1.0.0 `mcp.json`, or
 * explain why it cannot be done without guessing:
 * - `type` is always written; `http` becomes `streamable-http`;
 * - `command` must be one executable token; a bundled `${CLAUDE_PLUGIN_ROOT}/x`
 *   becomes `./x` (the spec forbids placeholders in `command`);
 * - an argument starting with `${CLAUDE_PLUGIN_ROOT}/` becomes `./…` when no
 *   `cwd` is set — the plugin root is then the working directory (§7.2.1) and
 *   Cursor does not expand `${PLUGIN_ROOT}` — otherwise `${PLUGIN_ROOT}/…`
 *   (TODO(verify): that Cursor resolves `./…` against the plugin root, as
 *   the spec's default working directory implies; same for the mcp template);
 * - elsewhere `${CLAUDE_PLUGIN_ROOT}`/`${CLAUDE_PLUGIN_DATA}` become
 *   `${PLUGIN_ROOT}`/`${PLUGIN_DATA}` in `args`, `env` and `cwd`.
 * Refused: user environment variables (`${API_KEY}`), shell command strings,
 * non-https remote URLs, `PLUGIN_ROOT`/`PLUGIN_DATA` keys in `env`, unknown
 * keys. Ported from the tested prototype (specs/repair-proto.mjs).
 */
export function toAgentPluginsMcp(claudeMcp: unknown): McpConversion {
  const servers = (claudeMcp as { mcpServers?: unknown } | undefined)
    ?.mcpServers;
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) {
    return { status: "manual", reason: "no mcpServers object" };
  }
  const out: Record<string, unknown> = {};
  for (const [name, raw] of Object.entries(servers)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { status: "manual", reason: `${name}: not an object` };
    }
    const s = raw as ClaudeMcpServer;
    const strings = [
      s.command,
      s.url,
      ...(Array.isArray(s.args) ? s.args : []),
      ...Object.values(
        s.env && typeof s.env === "object" ? (s.env as object) : {},
      ),
      ...Object.values(
        s.headers && typeof s.headers === "object" ? (s.headers as object) : {},
      ),
      s.cwd,
    ].filter((x): x is string => typeof x === "string");
    if (strings.some(hasForeignVariable)) {
      return {
        status: "manual",
        reason: `${name}: user environment variable expansion has no portable equivalent`,
      };
    }
    const extra = Object.keys(s).filter((k) => !SERVER_KEYS.has(k));
    if (extra.length > 0) {
      return {
        status: "manual",
        reason: `${name}: unsupported keys ${extra.join(", ")}`,
      };
    }
    if (s.command !== undefined) {
      if (s.type !== undefined && s.type !== "stdio") {
        return {
          status: "manual",
          reason: `${name}: command with type ${String(s.type)}`,
        };
      }
      if (typeof s.command !== "string") {
        return { status: "manual", reason: `${name}: command is not a string` };
      }
      let command = s.command;
      if (command.startsWith(CLAUDE_ROOT_SLASH)) {
        command = `./${command.slice(CLAUDE_ROOT_SLASH.length)}`;
      }
      const problem = commandProblem(command);
      if (problem) return { status: "manual", reason: `${name}: ${problem}` };
      const e: Record<string, unknown> = { type: "stdio", command };
      if (s.args !== undefined) {
        if (!isStringArray(s.args)) {
          return {
            status: "manual",
            reason: `${name}: args is not a string list`,
          };
        }
        e.args = s.args.map((a) =>
          s.cwd === undefined && a.startsWith(CLAUDE_ROOT_SLASH)
            ? `./${a.slice(CLAUDE_ROOT_SLASH.length)}`
            : substitute(a),
        );
      }
      if (s.env !== undefined) {
        if (!isStringRecord(s.env)) {
          return {
            status: "manual",
            reason: `${name}: env is not a string map`,
          };
        }
        if ("PLUGIN_ROOT" in s.env || "PLUGIN_DATA" in s.env) {
          return { status: "manual", reason: `${name}: reserved env name` };
        }
        const secret = Object.keys(s.env).find(isSecretName);
        if (secret) {
          return {
            status: "manual",
            reason: `${name}: env "${secret}" looks like a credential, and a portable mcp.json must not embed secrets`,
          };
        }
        e.env = Object.fromEntries(
          Object.entries(s.env).map(([k, v]) => [k, substitute(v)]),
        );
      }
      if (s.cwd !== undefined) {
        if (typeof s.cwd !== "string") {
          return { status: "manual", reason: `${name}: cwd is not a string` };
        }
        const cwd = substitute(s.cwd);
        const problem = cwdProblem(cwd);
        if (problem) return { status: "manual", reason: `${name}: ${problem}` };
        e.cwd = cwd;
      }
      out[name] = e;
    } else if (s.url !== undefined) {
      const type =
        s.type === "sse"
          ? "sse"
          : s.type === "http" || s.type === undefined
            ? "streamable-http"
            : undefined;
      if (!type) {
        return {
          status: "manual",
          reason: `${name}: unknown type ${String(s.type)}`,
        };
      }
      const problem = urlProblem(String(s.url));
      if (problem) return { status: "manual", reason: `${name}: ${problem}` };
      if (s.headers !== undefined && !isStringRecord(s.headers)) {
        return {
          status: "manual",
          reason: `${name}: headers is not a string map`,
        };
      }
      const secret = Object.keys(s.headers ?? {}).find(isSecretName);
      if (secret) {
        return {
          status: "manual",
          reason: `${name}: header "${secret}" looks like a credential, and a portable mcp.json must not embed secrets`,
        };
      }
      out[name] = {
        type,
        url: s.url,
        ...(s.headers !== undefined ? { headers: s.headers } : {}),
      };
    } else {
      return { status: "manual", reason: `${name}: neither command nor url` };
    }
  }
  const json = { $schema: AP_MCP_SCHEMA, mcpServers: out };
  // Never emit a file the spec would reject.
  const invalid = [...validateMcpData(json), ...checkMcpSemantics(json)].find(
    (p) => p.level === "error",
  );
  if (invalid) return { status: "manual", reason: invalid.message };
  return { status: "fixed", json };
}

// ---------------------------------------------------------------------------
// Offline schema validation (the spec forbids fetching schemas at load time)
// ---------------------------------------------------------------------------

export function schemasDir(version = AP_VERSION): string {
  return path.join(packageRoot(), "schemas", "agent-plugins", version);
}

let validators: { plugin: ValidateFunction; mcp: ValidateFunction } | undefined;

function getValidators(): { plugin: ValidateFunction; mcp: ValidateFunction } {
  if (!validators) {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const load = (file: string) =>
      JSON.parse(fs.readFileSync(path.join(schemasDir(), file), "utf8"));
    validators = {
      plugin: ajv.compile(load("plugin.schema.json")),
      mcp: ajv.compile(load("mcp.schema.json")),
    };
  }
  return validators;
}

export interface SchemaProblem {
  /** Fatal per the spec (the client rejects it) or only reported. */
  level: "error" | "warn";
  message: string;
}

function describe(e: ErrorObject): string {
  const at = e.instancePath || "(root)";
  if (e.keyword === "additionalProperties") {
    return `${at}: unknown field "${(e.params as { additionalProperty: string }).additionalProperty}"`;
  }
  return `${at}: ${e.message ?? e.keyword}`;
}

/**
 * Validate a root `plugin.json` against the embedded 1.0.0 schema. Per §5.2 an
 * unknown top-level field and a non-object `extensions` are reported and
 * ignored by clients (warnings); any other violation rejects the plugin.
 */
export function validateRootManifestData(data: unknown): SchemaProblem[] {
  const validate = getValidators().plugin;
  if (validate(data)) return [];
  return (validate.errors ?? []).map((e) => {
    const unknownTopLevel =
      e.keyword === "additionalProperties" && e.instancePath === "";
    // Only a non-object `extensions` itself is reported and ignored (§8.1); a
    // namespace whose value is not an object is a fatal violation (§5.2).
    const badExtensions =
      e.instancePath === "/extensions" && e.keyword === "type";
    return {
      level: unknownTopLevel || badExtensions ? "warn" : "error",
      message: describe(e),
    };
  });
}

/** Validate an Agent Plugins `mcp.json` against the embedded 1.0.0 schema. */
export function validateMcpData(data: unknown): SchemaProblem[] {
  const validate = getValidators().mcp;
  if (validate(data)) return [];
  // oneOf failures list every branch; keep the messages short and unique.
  const seen = new Set<string>();
  const problems: SchemaProblem[] = [];
  for (const e of validate.errors ?? []) {
    const message = describe(e);
    if (seen.has(message)) continue;
    seen.add(message);
    problems.push({ level: "error", message });
  }
  return problems;
}

/**
 * Reverse-domain namespaces (`com.example.client`) in `extensions` (§8): a
 * key without a dot is reported, not rejected.
 */
export function extensionProblems(data: unknown): SchemaProblem[] {
  const ext = (data as { extensions?: unknown } | undefined)?.extensions;
  if (!ext || typeof ext !== "object" || Array.isArray(ext)) return [];
  return Object.keys(ext)
    .filter((key) => !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(key))
    .map((key) => ({
      level: "warn" as const,
      message: `/extensions: "${key}" is not a reverse-domain namespace (e.g. com.example.client)`,
    }));
}

/**
 * What the Agent Plugins 1.0.0 MCP schema cannot express (§7.2.1, §9):
 * one-token `command`, bare or `./`; paths that stay in their root; absolute
 * http(s) URLs without user information or fragment, https outside loopback
 * hosts; valid HTTP header fields with unique (case-insensitive) names; no
 * credentials in `headers` (error) or `env` (warning); no placeholder in URLs
 * and headers (never expanded); `sse` is optional for clients. Filesystem
 * containment of `./` paths is checked by R13, which sees the disk.
 */
export function checkMcpSemantics(data: unknown): SchemaProblem[] {
  const servers = (data as { mcpServers?: unknown } | undefined)?.mcpServers;
  if (!servers || typeof servers !== "object") return [];
  const problems: SchemaProblem[] = [];
  const add = (level: "error" | "warn", name: string, message: string) =>
    problems.push({ level, message: `/mcpServers/${name}: ${message}` });
  for (const [name, raw] of Object.entries(servers)) {
    if (!raw || typeof raw !== "object") continue;
    const s = raw as Record<string, unknown>;
    if (s.type === "stdio") {
      if (typeof s.command === "string") {
        const problem = commandProblem(s.command);
        if (problem) add("error", name, problem);
      }
      if (typeof s.cwd === "string") {
        const problem = cwdProblem(s.cwd);
        if (problem) add("error", name, problem);
      }
      for (const key of Object.keys(isStringRecord(s.env) ? s.env : {})) {
        if (isSecretName(key)) {
          add(
            "warn",
            name,
            `env "${key}" looks like a credential: env values are visible package data, never put secrets there`,
          );
        }
      }
    } else if (s.type === "streamable-http" || s.type === "sse") {
      if (typeof s.url === "string") {
        const problem = urlProblem(s.url);
        if (problem) add("error", name, problem);
        if (s.url.includes("${"))
          add("warn", name, "url placeholders are not expanded");
      }
      const headers = isStringRecord(s.headers) ? s.headers : {};
      const seen = new Set<string>();
      for (const [key, value] of Object.entries(headers)) {
        const invalid = headerProblem(key, value);
        if (invalid) add("error", name, invalid);
        const lower = key.toLowerCase();
        if (seen.has(lower))
          add(
            "error",
            name,
            `header "${key}" is defined twice (names are case-insensitive)`,
          );
        seen.add(lower);
        if (isSecretName(key))
          add(
            "error",
            name,
            `header "${key}" looks like a credential: headers must not embed secrets`,
          );
        if (value.includes("${"))
          add("warn", name, `header "${key}": placeholders are not expanded`);
      }
      if (s.type === "sse") {
        add(
          "warn",
          name,
          "the legacy sse transport is optional and not supported by every client (Codex, Antigravity); prefer streamable-http",
        );
      }
    }
  }
  return problems;
}
