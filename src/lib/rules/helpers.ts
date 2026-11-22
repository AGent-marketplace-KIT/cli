import { configPath } from "../config.js";
import { parseJson } from "../fsutils.js";
import type { Marketplace } from "../marketplace.js";
import { stringifyLike } from "../vfs.js";
import { relPath } from "./context.js";
import type { RepairContext } from "./types.js";

/** The catalog as currently staged in `ctx.fs` (fixes re-read it). */
export function stagedCatalog(
  ctx: RepairContext,
): { text: string; mp: Marketplace } | undefined {
  try {
    const text = ctx.fs.readText(ctx.catalogPath);
    const mp = parseJson<Marketplace>(text, ctx.catalogPath);
    return Array.isArray(mp?.plugins) ? { text, mp } : undefined;
  } catch {
    return undefined;
  }
}

/** Stage a JSON file, keeping the indentation of its current content. */
export function stageJson(
  ctx: RepairContext,
  abs: string,
  data: unknown,
): void {
  let original: string | undefined;
  try {
    original = ctx.fs.readText(abs);
  } catch {
    original = undefined;
  }
  ctx.fs.write(abs, stringifyLike(data, original));
}

/** Stage the catalog. */
export function stageCatalog(ctx: RepairContext, mp: Marketplace): void {
  stageJson(ctx, ctx.catalogPath, mp);
}

/** The catalog path relative to the root, for findings. */
export function catalogFile(ctx: RepairContext): string {
  return relPath(ctx.root, ctx.catalogPath);
}

/** JSON-ish one-line rendering for before/after. */
export function show(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** agmk.json as currently staged (an empty object when absent or invalid). */
export function stagedConfig(ctx: RepairContext): Record<string, unknown> {
  try {
    const data = JSON.parse(ctx.fs.readText(configPath(ctx.root)));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

/** Merge `patch` into the staged agmk.json. */
export function stageConfig(
  ctx: RepairContext,
  patch: Record<string, unknown>,
): void {
  stageJson(ctx, configPath(ctx.root), { ...stagedConfig(ctx), ...patch });
}
