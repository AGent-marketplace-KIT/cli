import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  configPath,
  legacyConfigKeys,
  readConfig,
  writeConfig,
} from "./config.js";
import { JsonFileError, UserError } from "./fsutils.js";
import type { Marketplace } from "./marketplace.js";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-config-"));
  tmpDirs.push(d);
  return d;
}
const legacyMp: Marketplace = {
  name: "m",
  owner: { name: "o" },
  metadata: { pluginRoot: "./legacy", targets: ["claude-code", "codex"] },
  plugins: [],
};

describe("readConfig", () => {
  it("defaults to ./plugins and the default agents", () => {
    expect(readConfig(tmp())).toEqual({
      pluginRoot: "./plugins",
      targets: ["claude-code", "copilot"],
    });
  });

  it("falls back to the legacy catalog metadata (agmk ≤ 0.10)", () => {
    expect(readConfig(tmp(), legacyMp)).toEqual({
      pluginRoot: "./legacy",
      targets: ["claude-code", "codex"],
    });
  });

  it("prefers agmk.json over the legacy location, key by key", () => {
    const root = tmp();
    fs.writeFileSync(configPath(root), JSON.stringify({ targets: ["cursor"] }));
    expect(readConfig(root, legacyMp)).toEqual({
      pluginRoot: "./legacy",
      targets: ["cursor"],
    });
  });

  it("reports an invalid agmk.json with its position", () => {
    const root = tmp();
    fs.writeFileSync(configPath(root), '{ "targets": [ }');
    expect(() => readConfig(root)).toThrow(JsonFileError);
  });

  it("rejects wrongly typed settings", () => {
    const root = tmp();
    fs.writeFileSync(configPath(root), JSON.stringify({ targets: "codex" }));
    expect(() => readConfig(root)).toThrow(UserError);
  });
});

describe("writeConfig", () => {
  it("merges into agmk.json and keeps other keys", () => {
    const root = tmp();
    fs.writeFileSync(
      configPath(root),
      JSON.stringify({ custom: 1, targets: ["a"] }),
    );
    writeConfig(root, { targets: ["claude-code"] });
    expect(JSON.parse(fs.readFileSync(configPath(root), "utf8"))).toEqual({
      custom: 1,
      targets: ["claude-code"],
    });
  });
});

describe("legacyConfigKeys", () => {
  it("lists the agmk settings still stored in the catalog", () => {
    expect(legacyConfigKeys(legacyMp)).toEqual(["pluginRoot", "targets"]);
    expect(legacyConfigKeys({ ...legacyMp, metadata: {} })).toEqual([]);
  });
});
