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
const CWD_RE = /^(?:\.\/|\$\{PLUGIN_ROOT\}(?:\/|$)|\$\{PLUGIN_DATA\}(?:\/|$))/;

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
      if (command === "" || command.includes("${") || /\s/.test(command)) {
        return {
          status: "manual",
          reason: `${name}: command is not a single executable token`,
        };
      }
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
        e.env = Object.fromEntries(
          Object.entries(s.env).map(([k, v]) => [k, substitute(v)]),
        );
      }
      if (s.cwd !== undefined) {
        if (typeof s.cwd !== "string") {
          return { status: "manual", reason: `${name}: cwd is not a string` };
        }
        const cwd = substitute(s.cwd);
        if (!CWD_RE.test(cwd)) {
          return {
            status: "manual",
            reason: `${name}: cwd is not plugin-relative (./, \${PLUGIN_ROOT} or \${PLUGIN_DATA})`,
          };
        }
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
      let url: URL;
      try {
        url = new URL(String(s.url));
      } catch {
        return { status: "manual", reason: `${name}: invalid url` };
      }
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(
        url.hostname,
      );
      if (
        url.protocol !== "https:" &&
        !(url.protocol === "http:" && loopback)
      ) {
        return { status: "manual", reason: `${name}: non-https remote url` };
      }
      if (s.headers !== undefined && !isStringRecord(s.headers)) {
        return {
          status: "manual",
          reason: `${name}: headers is not a string map`,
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
  return { status: "fixed", json: { $schema: AP_MCP_SCHEMA, mcpServers: out } };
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
    const badExtensions = e.instancePath.startsWith("/extensions");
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
