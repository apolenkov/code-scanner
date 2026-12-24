import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { INTERNAL_DOMAIN_SEED } from "@codescan/core";
import { onTestFinished } from "vitest";

import type { GitleaksReportEntry } from "../gitleaks-report/gitleaks-report.js";
import { buildGitleaksConfig, DEFAULT_MARKERS } from "../gitleaks-run/corp-toml.js";
import type { ExecFileOptions } from "../gitleaks-run/gitleaks-exec.js";
import type { OssExecFileFn } from "./gitleaks.adapter.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";

// The staleness threshold of the temp sweep is one hour (spec detector-oss-rules-runtime).
export const STALE_TEMP_AGE_MS = 3_600_000;

export const makeTmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "oss-test-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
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
export const registerCleanup = (): void => undefined;

export interface ScanGitleaksFilesOptions {
  readonly binaryPath?: string;
  readonly maxFileBytes?: number;
  readonly prefix?: string;
}

export interface GitleaksHitSummary {
  readonly kind: string;
  readonly startLine: number;
}

export const scanGitleaksFiles = async (
  files: Readonly<Record<string, string | Buffer>>,
  options: ScanGitleaksFilesOptions = {},
): Promise<(path: string) => readonly GitleaksHitSummary[]> => {
  const repo = mkdtempSync(join(tmpdir(), options.prefix ?? "codescan-gitleaks-"));
  onTestFinished(() => {
    rmSync(repo, { recursive: true, force: true });
  });
  Object.entries(files).forEach(([path, content]) => {
    writeRepoFile(repo, path, content);
  });
  const result = await runGitleaksScan({
    repoRoot: repo,
    configToml: buildGitleaksConfig(INTERNAL_DOMAIN_SEED, DEFAULT_MARKERS),
    trackedPaths: new Set(Object.keys(files)),
    ...(options.binaryPath === undefined ? {} : { binaryPath: options.binaryPath }),
    ...(options.maxFileBytes === undefined ? {} : { maxFileBytes: options.maxFileBytes }),
  });
  if (!result.ok) throw new Error(result.code);
  return (path: string) =>
    (result.byFile.get(path) ?? []).map(({ kind, startLine }) => ({
      kind,
      startLine,
    }));
};

export const secretOn = (startLine: number): GitleaksHitSummary => ({
  kind: "credential-secret",
  startLine,
});
