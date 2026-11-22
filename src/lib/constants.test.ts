import { describe, expect, it } from "vitest";
import {
  isReservedMarketplaceName,
  isValidEmail,
  KEBAB_CASE_RE,
  MAX_NAME_LENGTH,
  marketplaceNameError,
  pluginNameError,
  RESERVED_MARKETPLACE_NAMES,
} from "./constants.js";

describe("KEBAB_CASE_RE", () => {
  it.each([
    "a",
    "abc",
    "my-plugin",
    "tdd-coach",
    "a1-b2c3",
  ])("accepts %s", (name) => {
    expect(KEBAB_CASE_RE.test(name)).toBe(true);
  });

  it.each([
    "",
    "-x",
    "x-",
    "My-Plugin",
    "my_plugin",
    "my--plugin",
    "a b",
  ])("rejects %s", (name) => {
    expect(KEBAB_CASE_RE.test(name)).toBe(false);
  });
});

describe("reserved marketplace names", () => {
  it("lists the 30 names reserved by Claude Code", () => {
    expect(RESERVED_MARKETPLACE_NAMES).toHaveLength(30);
    expect(new Set(RESERVED_MARKETPLACE_NAMES).size).toBe(30);
  });

  it.each(RESERVED_MARKETPLACE_NAMES)("refuses %s", (name) => {
    expect(isReservedMarketplaceName(name)).toBe(true);
    expect(marketplaceNameError(name)).toMatch(/reserved/);
  });

  it.each([
    "GitHub",
    "NPM",
    "claude.code.plugins",
    "Claude Code Plugins",
    "claude-code-plugins.",
    "claudeai-x",
    "claudeai.tools",
  ])("refuses the variant %s", (name) => {
    expect(isReservedMarketplaceName(name)).toBe(true);
  });

  it.each([
    "claude_code_plugins",
    "my-marketplace",
    "claude-code-plugins-extra",
    "github-tools",
  ])("accepts %s", (name) => {
    expect(isReservedMarketplaceName(name)).toBe(false);
  });
});

describe("name length", () => {
  it("accepts 64 characters and refuses 65", () => {
    const ok = "a".repeat(MAX_NAME_LENGTH);
    const tooLong = "a".repeat(MAX_NAME_LENGTH + 1);
    expect(pluginNameError(ok)).toBeUndefined();
    expect(marketplaceNameError(ok)).toBeUndefined();
    expect(pluginNameError(tooLong)).toMatch(/65 characters/);
    expect(marketplaceNameError(tooLong)).toMatch(/65 characters/);
  });
});

describe("isValidEmail", () => {
  it.each([
    "a@b.co",
    "first.last+tag@sub.example.org",
    "team@example.com",
  ])("accepts %s", (email) => {
    expect(isValidEmail(email)).toBe(true);
  });

  it.each([
    "a@b.c",
    "x@localhost",
    "no-at-sign",
    ".a@b.co",
    "a..b@c.co",
    "a@b..co",
  ])("refuses %s", (email) => {
    expect(isValidEmail(email)).toBe(false);
  });
});
