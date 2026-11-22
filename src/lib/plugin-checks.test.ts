import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  frontmatterFiles,
  hookScripts,
  parseFrontmatter,
  skillFiles,
} from "./plugin-checks.js";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function fixture(files: Record<string, string | object>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agmk-checks-"));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(
      abs,
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return dir;
}

describe("parseFrontmatter", () => {
  it("parses a valid frontmatter and keeps types", () => {
    expect(
      parseFrontmatter(
        '---\ndescription: "x: y"\nargument-hint: [target]\ndisable-model-invocation: true\n---\nBody\n',
      ),
    ).toEqual({
      status: "ok",
      data: {
        description: "x: y",
        "argument-hint": ["target"],
        "disable-model-invocation": true,
      },
    });
  });

  it("reports what a strict YAML parser rejects, and a missing frontmatter", () => {
    expect(
      parseFrontmatter('---\ndescription: "Fait X: "quoted""\n---\n').status,
    ).toBe("error");
    expect(
      parseFrontmatter("---\ndescription: Does X: when Y\n---\n").status,
    ).toBe("error");
    expect(parseFrontmatter("# no frontmatter\n").status).toBe("none");
  });
});

describe("skillFiles and frontmatterFiles", () => {
  it("list the skills, agents and commands of a plugin", () => {
    const dir = fixture({
      "skills/a/SKILL.md": "---\nname: a\n---\n",
      "skills/no-skill-md/README.md": "x",
      "agents/x.md": "x",
      "commands/c.md": "x",
      "commands/notes.txt": "x",
    });
    expect(skillFiles(dir).map(([name]) => name)).toEqual(["a"]);
    expect(
      frontmatterFiles(dir).map((f) =>
        path.relative(dir, f).split(path.sep).join("/"),
      ),
    ).toEqual(["skills/a/SKILL.md", "agents/x.md", "commands/c.md"]);
  });
});

describe("hookScripts", () => {
  it("finds scripts run directly, with or without quotes, not via an interpreter", () => {
    const dir = fixture({
      "hooks/hooks.json": {
        hooks: {
          A: [{ hooks: [{ command: '"${CLAUDE_PLUGIN_ROOT}"/scripts/a.sh' }] }],
          B: [
            {
              hooks: [{ command: '"${CLAUDE_PLUGIN_ROOT}/scripts/b.sh" --x' }],
            },
          ],
          C: [{ hooks: [{ command: "${CLAUDE_PLUGIN_ROOT}/scripts/c.sh" }] }],
          D: [
            { hooks: [{ command: "bash ${CLAUDE_PLUGIN_ROOT}/scripts/d.sh" }] },
          ],
        },
      },
    });
    expect(hookScripts(dir).map((s) => s.rel)).toEqual([
      "scripts/a.sh",
      "scripts/b.sh",
      "scripts/c.sh",
    ]);
  });
});
