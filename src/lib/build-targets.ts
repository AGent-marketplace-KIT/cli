import path from "node:path";
import {
  type Marketplace,
  marketplaceDescription,
  type PluginEntry,
  type PluginManifest,
} from "./marketplace.js";

export interface GeneratedFile {
  /** Path relative to the marketplace root. */
  relPath: string;
  content: string;
}

/** What `build` read on disk about a local plugin of the catalog. */
export interface LocalBuildPlugin {
  manifest: PluginManifest;
  /** Component layout, for the per-target manifest mirrors. */
  has: {
    /** `skills/` directory. */
    skillsDir: boolean;
    /** `.mcp.json` (Claude Code format). */
    claudeMcp: boolean;
    /** `mcp.json` (Agent Plugins format, read by Cursor by default). */
    standardMcp: boolean;
    /** `hooks/hooks.json` (Claude Code format). */
    claudeHooks: boolean;
    /** Root `plugin.json` with an Agent Plugins `$schema`. */
    rootManifest: boolean;
    /** An existing `.codex-plugin/plugin.json`. */
    codexMirror: boolean;
  };
}

/** One catalog entry, in catalog order, with what is known about it locally. */
export interface BuildEntry {
  entry: PluginEntry;
  /**
   * For a local (string) source: the plugin directory relative to the
   * marketplace root, POSIX, without a leading `./` (e.g. `plugins/x`).
   */
  relDir?: string;
  /** Local plugin whose files could be read. */
  plugin?: LocalBuildPlugin;
  /** Local plugin that could not be read (reported by `build`). */
  error?: string;
}

export interface BuildContext {
  mp: Marketplace;
  entries: BuildEntry[];
}

export interface BuildOutput {
  files: GeneratedFile[];
  /** Entries left out of a registry or features a target cannot use. */
  warnings: string[];
  /** Informational: nothing is wrong, but something is worth knowing. */
  notices: string[];
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Keep only `allowed` keys, in the source manifest's order. */
function pick(
  manifest: PluginManifest,
  allowed: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(manifest)) {
    if (allowed.includes(key)) out[key] = value;
  }
  return out;
}

/** True for a local entry whose directory stays inside the marketplace. */
function isInsideRoot(relDir: string): boolean {
  return relDir !== ".." && !relDir.startsWith("../");
}

/** Manifest fields Cursor's plugin.json accepts. */
export const CURSOR_MANIFEST_FIELDS = [
  "name",
  "description",
  "version",
  "author",
  "homepage",
  "repository",
  "license",
  "keywords",
  "logo",
  "rules",
  "agents",
  "skills",
  "commands",
  "hooks",
  "mcpServers",
  "variables",
] as const;

/** Manifest fields Codex's plugin.json accepts. */
export const CODEX_MANIFEST_FIELDS = [
  "name",
  "version",
  "description",
  "author",
  "homepage",
  "repository",
  "license",
  "keywords",
  "skills",
  "mcpServers",
  "apps",
  "hooks",
  "interface",
] as const;

/**
 * `.cursor-plugin/plugin.json`: the Claude manifest filtered to the fields
 * Cursor knows (no `userConfig`, `lspServers`, `channels`…).
 */
export function cursorManifest(
  b: BuildEntry & { plugin: LocalBuildPlugin },
): unknown {
  const { manifest, has } = b.plugin;
  const out = pick(manifest, CURSOR_MANIFEST_FIELDS);
  out.name = manifest.name || b.entry.name;
  // Cursor reads mcp.json by default, not Claude's .mcp.json; it expands
  // ${CLAUDE_PLUGIN_ROOT}, so pointing it at the Claude file is enough.
  // TODO(verify): confirm in Cursor that `"mcpServers": "./.mcp.json"` loads.
  if (has.claudeMcp && !has.standardMcp && out.mcpServers === undefined) {
    out.mcpServers = "./.mcp.json";
  }
  return out;
}

/**
 * `.codex-plugin/plugin.json`: the Claude manifest filtered to the fields
 * Codex knows, pointing at the plugin's skills and MCP servers.
 */
export function codexManifest(
  b: BuildEntry & { plugin: LocalBuildPlugin },
): unknown {
  const { manifest, has } = b.plugin;
  const out = pick(manifest, CODEX_MANIFEST_FIELDS);
  out.name = manifest.name || b.entry.name;
  if (has.skillsDir && out.skills === undefined) out.skills = "./skills/";
  if (has.claudeMcp && out.mcpServers === undefined) {
    out.mcpServers = "./.mcp.json";
  }
  return out;
}

function sourceKind(source: PluginEntry["source"]): string {
  if (typeof source === "string") return "path";
  return String((source as { source?: unknown }).source ?? "unknown");
}

/**
 * Codex source for a catalog entry. Codex ignores the catalog's `github`
 * sources but accepts `url` (a git URL) and `git-subdir`, so `github` is
 * converted; local paths become `{ source: "local", path }`.
 */
export function codexSource(
  b: BuildEntry,
): Record<string, unknown> | undefined {
  const src = b.entry.source;
  if (typeof src === "string") {
    if (b.relDir === undefined || !isInsideRoot(b.relDir)) return undefined;
    return { source: "local", path: `./${b.relDir}` };
  }
  if (!src || typeof src !== "object") return undefined;
  const kind = (src as { source?: unknown }).source;
  if (kind === "github") {
    const { repo, ref, sha } = src as {
      repo?: unknown;
      ref?: unknown;
      sha?: unknown;
    };
    if (typeof repo !== "string") return undefined;
    return {
      source: "url",
      url: `https://github.com/${repo}.git`,
      ...(ref !== undefined ? { ref } : {}),
      ...(sha !== undefined ? { sha } : {}),
    };
  }
  if (kind === "url" || kind === "git-subdir" || kind === "npm") {
    return { ...src };
  }
  return undefined;
}

/**
 * Cursor target. A repo-root registry with string sources (same shape as the
 * Claude catalog) plus a per-plugin .cursor-plugin/plugin.json mirror.
 * @see https://cursor.com/docs/reference/plugins
 */
export function generateCursor(ctx: BuildContext): BuildOutput {
  const { mp, entries } = ctx;
  const warnings: string[] = [];
  const description = marketplaceDescription(mp);
  const version = mp.metadata?.version;
  const plugins: { name: string; source: string }[] = [];
  for (const b of entries) {
    if (typeof b.entry.source !== "string") {
      // TODO(verify): Cursor documents only path sources; remote entries are
      // left out until a remote form is confirmed — never silently.
      warnings.push(
        `Cursor: "${b.entry.name}" is left out of .cursor-plugin/marketplace.json: its ${sourceKind(b.entry.source)} source is remote, and the Cursor registry only lists plugins stored in the repository.`,
      );
      continue;
    }
    if (b.relDir === undefined || !isInsideRoot(b.relDir)) {
      warnings.push(
        `Cursor: "${b.entry.name}" is left out: its source points outside the marketplace.`,
      );
      continue;
    }
    plugins.push({ name: b.entry.name, source: `./${b.relDir}` });
    if (b.plugin?.has.claudeHooks) {
      warnings.push(
        `Cursor: "${b.entry.name}" has hooks in the Claude Code format (hooks/hooks.json), not compatible with Cursor (different events and structure); they are not translated.`,
      );
    }
  }
  const registry = {
    name: mp.name,
    owner: mp.owner,
    ...(description || version
      ? {
          metadata: {
            ...(description ? { description } : {}),
            ...(version ? { version } : {}),
          },
        }
      : {}),
    plugins,
  };
  const files: GeneratedFile[] = [
    {
      relPath: path.posix.join(".cursor-plugin", "marketplace.json"),
      content: json(registry),
    },
  ];
  for (const b of entries) {
    if (!b.plugin || b.relDir === undefined || !isInsideRoot(b.relDir))
      continue;
    files.push({
      relPath: path.posix.join(b.relDir, ".cursor-plugin", "plugin.json"),
      content: json(cursorManifest({ ...b, plugin: b.plugin })),
    });
  }
  return { files, warnings, notices: [] };
}

/**
 * Codex CLI target. Repo-root registry at .agents/plugins/marketplace.json,
 * which Codex reads instead of the Claude catalog when it exists, so it lists
 * every catalog entry (remote ones converted to sources Codex supports), plus
 * a per-plugin .codex-plugin/plugin.json mirror for local plugins that have no
 * Agent Plugins root manifest (Codex prefers that one).
 * @see https://developers.openai.com/codex/plugins/build
 */
export function generateCodex(ctx: BuildContext): BuildOutput {
  const { mp, entries } = ctx;
  const warnings: string[] = [];
  const notices: string[] = [];
  const plugins: unknown[] = [];
  for (const b of entries) {
    const source = codexSource(b);
    if (!source) {
      warnings.push(
        `Codex: "${b.entry.name}" is left out of .agents/plugins/marketplace.json: unsupported source ${JSON.stringify(b.entry.source)}.`,
      );
      continue;
    }
    plugins.push({
      name: b.entry.name,
      source,
      policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
      category:
        typeof b.entry.category === "string"
          ? b.entry.category
          : "Productivity",
    });
  }
  const files: GeneratedFile[] = [
    {
      relPath: path.posix.join(".agents", "plugins", "marketplace.json"),
      content: json({ name: mp.name, plugins }),
    },
  ];
  for (const b of entries) {
    if (!b.plugin || b.relDir === undefined || !isInsideRoot(b.relDir))
      continue;
    if (b.plugin.has.rootManifest) {
      if (b.plugin.has.codexMirror) {
        notices.push(
          `Codex: "${b.entry.name}" has an Agent Plugins plugin.json, which Codex prefers: ${b.relDir}/.codex-plugin/plugin.json is no longer needed (agmk does not delete it).`,
        );
      }
      continue;
    }
    files.push({
      relPath: path.posix.join(b.relDir, ".codex-plugin", "plugin.json"),
      content: json(codexManifest({ ...b, plugin: b.plugin })),
    });
  }
  return { files, warnings, notices };
}

export type RegistryGenerator = (ctx: BuildContext) => BuildOutput;

/** Targets `agmk build` can generate. Keyed by agent id. */
export const BUILD_GENERATORS: Record<string, RegistryGenerator> = {
  cursor: generateCursor,
  codex: generateCodex,
};

/** Repo-root registry file for each buildable target (detects prior builds). */
export const BUILD_ROOT_REGISTRY: Record<string, string> = {
  cursor: path.posix.join(".cursor-plugin", "marketplace.json"),
  codex: path.posix.join(".agents", "plugins", "marketplace.json"),
};

export function isBuildable(id: string): boolean {
  return id in BUILD_GENERATORS;
}
