import { execFileSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import type { DiscoveredEntry } from "../git-discovery/git-discovery.adapter.js";

export const MAX_FILE_BYTES = 1024;

export const entry = (overrides: Partial<DiscoveredEntry> = {}): DiscoveredEntry => ({
  path: "src/a.ts",
  absPath: "/repo/src/a.ts",
  mode: 0o10_0644,
  ...overrides,
});

export const withTempRepo = async (
  run: (repoDir: string, outsideDir: string) => Promise<void>,
): Promise<void> => {
  const parentDir = await mkdtemp(join(tmpdir(), "code-scanner-file-source-"));
  const repoDir = join(parentDir, "repo");
  const outsideDir = join(parentDir, "outside");
  await mkdir(repoDir);
  await mkdir(outsideDir);
  try {
    await run(repoDir, outsideDir);
  } finally {
    await rm(parentDir, { recursive: true, force: true });
  }
};

/** mkfifo(1) for FIFO substitution cases — resolved from PATH plus the
 * usual system locations; supported POSIX hosts always ship it. */
const MKFIFO = [...(process.env.PATH?.split(delimiter) ?? []), "/usr/bin", "/bin"]
  .map((directory) => join(directory, "mkfifo"))
  .find((candidate) => {
    try {
      accessSync(candidate, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });

export const mkfifo = (path: string): void => {
  if (MKFIFO === undefined) {
    throw new Error("mkfifo must be available on supported POSIX hosts");
  }
  execFileSync(MKFIFO, [path]);
};
