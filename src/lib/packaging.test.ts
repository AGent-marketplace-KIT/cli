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
});
