import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { packageRoot } from "./fsutils.js";

interface PackedFile {
  path: string;
  mode: number;
}

describe("npm package contents", () => {
  it.skipIf(process.platform === "win32")(
    "ships the hook script template as executable (B5)",
    () => {
      const out = execFileSync("npm", ["pack", "--dry-run", "--json"], {
        cwd: packageRoot(),
        stdio: ["ignore", "pipe", "pipe"],
      }).toString();
      const [pack] = JSON.parse(out) as [{ files: PackedFile[] }];
      const script = pack.files.find(
        (f) =>
          f.path === "templates/plugins/hook/scripts/{{pluginName}}.sh.tpl",
      );
      expect(script).toBeDefined();
      expect((script?.mode ?? 0) & 0o777).toBe(0o755);
    },
    60_000,
  );

  it("ships the embedded Agent Plugins schemas with their license", () => {
    const out = execFileSync("npm", ["pack", "--dry-run", "--json"], {
      cwd: packageRoot(),
      stdio: ["ignore", "pipe", "pipe"],
    }).toString();
    const [pack] = JSON.parse(out) as [{ files: PackedFile[] }];
    const paths = pack.files.map((f) => f.path);
    for (const file of [
      "schemas/agent-plugins/1.0.0/plugin.schema.json",
      "schemas/agent-plugins/1.0.0/mcp.schema.json",
      "schemas/agent-plugins/LICENSE",
      "schemas/agent-plugins/NOTICE",
    ])
      expect(paths).toContain(file);
  }, 60_000);
});
