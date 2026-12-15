// Tests for ignored local artifact paths.
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

describe("local artifact exclusions", () => {
  it("ignores SQLite files and sidecars even in nested directories", async () => {
    await [".db", ".db-shm", ".db-wal"].reduce(async (previous, suffix) => {
      await previous;
      const path = `tools/synthetic-state/history${suffix}`;
      const { stdout } = await execFileAsync("git", ["check-ignore", "--no-index", "--", path]);
      expect(stdout.trim()).toBe(path);
    }, Promise.resolve());
  });

  it.each([
    ".worktrees/synthetic-entry.ts",
    ".devin-artifacts/synthetic-entry.ts",
    ".kilo/synthetic-entry.ts",
    ".agents/synthetic-entry.ts",
    ".rpiv/synthetic-entry.ts",
    "examples/.demo-work/synthetic-entry.ts",
    "tools/synthetic.tsbuildinfo",
  ])("keeps Prettier out of %s through its default ignore files", async (path) => {
    const { stdout } = await execFileAsync(process.execPath, [
      require.resolve("prettier/bin/prettier.cjs"),
      "--file-info",
      path,
    ]);
    const info: unknown = JSON.parse(stdout);
    expect(info).toMatchObject({ ignored: true });
  });
});
