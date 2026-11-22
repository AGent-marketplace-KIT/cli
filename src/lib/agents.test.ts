import { describe, expect, it } from "vitest";
import {
  AGENT_ADAPTERS,
  getAdapter,
  parseAgentList,
  renderInstallSections,
} from "./agents.js";

describe("renderInstallSections", () => {
  it.each(AGENT_ADAPTERS.map((a) => a.id))("renders %s", (id) => {
    expect(
      renderInstallSections([id], "acme/marketplace", "acme-plugins"),
    ).toMatchSnapshot();
  });
});

describe("agent tiers", () => {
  it("serves Claude Code, Copilot and Codex natively", () => {
    for (const id of ["claude-code", "copilot", "codex"])
      expect(getAdapter(id)?.tier, id).toBe(1);
  });

  it("serves Cursor through a generated registry", () => {
    expect(getAdapter("cursor")?.tier).toBe(2);
  });

  it("serves VS Code, Kiro and Antigravity through portable plugins", () => {
    for (const id of ["vscode", "kiro", "antigravity"])
      expect(getAdapter(id)?.tier, id).toBe(3);
  });

  it("records OpenCode and Windsurf as intent only", () => {
    for (const id of ["opencode", "windsurf"])
      expect(getAdapter(id)?.tier, id).toBe(4);
  });
});

describe("parseAgentList", () => {
  it("maps the deprecated gemini id to antigravity with a warning", () => {
    const { ids, unknown, deprecated } = parseAgentList("claude-code,gemini");
    expect(ids).toEqual(["claude-code", "antigravity"]);
    expect(unknown).toEqual([]);
    expect(deprecated).toHaveLength(1);
    expect(deprecated[0]).toMatch(/2026-06-18/);
  });

  it("does not duplicate an agent given twice through its alias", () => {
    expect(parseAgentList("antigravity,gemini").ids).toEqual(["antigravity"]);
  });

  it("reports unknown ids", () => {
    expect(parseAgentList("claude-code,nope").unknown).toEqual(["nope"]);
  });
});
