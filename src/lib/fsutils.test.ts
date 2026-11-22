import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  JsonFileError,
  jsonErrorOffset,
  readJson,
  renderTemplate,
} from "./fsutils.js";

describe("renderTemplate", () => {
  it("replaces known placeholders", () => {
    expect(renderTemplate("Hello {{name}}!", { name: "world" })).toBe(
      "Hello world!",
    );
  });

  it("replaces every occurrence of a placeholder", () => {
    expect(renderTemplate("{{a}}-{{a}}-{{b}}", { a: "x", b: "y" })).toBe(
      "x-x-y",
    );
  });

  it("leaves unknown placeholders untouched", () => {
    expect(renderTemplate("{{known}} {{unknown}}", { known: "ok" })).toBe(
      "ok {{unknown}}",
    );
  });

  it("returns the content unchanged when there are no placeholders", () => {
    expect(renderTemplate("plain text", {})).toBe("plain text");
  });
});

describe("readJson errors", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-json-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("reports the path, line and column of a syntax error", () => {
    const file = path.join(dir, "bad.json");
    fs.writeFileSync(file, '{\n  "description": "say "hi""\n}\n');
    let err: unknown;
    try {
      readJson(file);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(JsonFileError);
    const e = err as JsonFileError;
    expect(e.file).toBe(file);
    expect(e.line).toBe(2);
    expect(e.column).toBeGreaterThan(1);
    expect(e.message).toMatch(/bad\.json: invalid JSON at line 2, column \d+/);
  });

  it("locates an unexpected end of input", () => {
    const file = path.join(dir, "short.json");
    fs.writeFileSync(file, '{\n  "a": [1, 2');
    try {
      readJson(file);
      expect.unreachable();
    } catch (e) {
      expect((e as JsonFileError).line).toBe(2);
    }
  });
});

describe("jsonErrorOffset", () => {
  it.each([
    ['{"a": 1}', undefined],
    ['[1, "x\\n", true, null, -2.5e3]', undefined],
    ["[,]", 1],
    ['{"a": tru}', 6],
    ['{"a": "b"} x', 11],
    ['{"a": "line\nbreak"}', 11],
  ])("locates the first error in %j", (text, offset) => {
    expect(jsonErrorOffset(text)).toBe(offset);
    if (offset === undefined) expect(() => JSON.parse(text)).not.toThrow();
    else expect(() => JSON.parse(text)).toThrow();
  });

  it("gives a line and column when V8 reports no position", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-json2-"));
    const file = path.join(dir, "m.json");
    fs.writeFileSync(file, '{\n  "plugins": [,]\n}\n');
    try {
      readJson(file);
      expect.unreachable();
    } catch (e) {
      expect((e as JsonFileError).line).toBe(2);
      expect((e as JsonFileError).column).toBe(15); // the ","
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
