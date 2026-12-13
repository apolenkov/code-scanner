import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach } from "vitest";

import type { OssExecFileFn } from "./gitleaks.adapter.js";
import type { ExecFileOptions } from "./gitleaks-exec.js";
import type { GitleaksReportEntry } from "./gitleaks-report.js";

// The staleness threshold of the temp sweep is one hour (spec detector-oss-rules-runtime).
export const STALE_TEMP_AGE_MS = 60 * 60 * 1000;

const tmpRoots: string[] = [];

export const makeTmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "oss-test-"));
  tmpRoots.push(dir);
  return dir;
};

export const writeRepoFile = (
  root: string,
  path: string,
  content: string | Buffer = "fixture\n",
): void => {
  const absolutePath = join(root, path);
  mkdirSync(dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, content);
};

export const reportPathOf = (args: readonly string[]): string => {
  const index = args.indexOf("--report-path");
  const path = args[index + 1];
  if (index === -1 || path === undefined) {
    throw new Error("fake exec: --report-path missing");
  }
  return path;
};

export const fakeExecWriting =
  (entries: readonly GitleaksReportEntry[]): OssExecFileFn =>
  (_file, args, options: ExecFileOptions) => {
    writeFileSync(
      reportPathOf(args),
      JSON.stringify(
        entries.map((entry) => ({
          ...entry,
          File: join(options.cwd, "repo", entry.File),
        })),
      ),
    );
    return Promise.resolve({ stdout: "", stderr: "" });
  };

export const tracked = new Set(["src/tracked.ts", "docs/doc.md"]);
export const registerCleanup = (): void => {
  afterEach(() => {
    tmpRoots
      .splice(0)
      .forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  });
};
