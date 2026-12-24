// Runs the bare scanners over a corpus working tree for the comparison with
// the `oss` stream (spec capability recall-comparison). Both tools run with
// their own defaults: no config file, no network verification. `.git` is
// excluded for trufflehog (gitleaks `dir` does not read it), so every run
// reads the same files.

import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { promisify } from "node:util";

import type { ObservedFinding } from "../recall-metrics/recall-match.js";
import { parseGitleaksReport, parseTrufflehogReport } from "./recall-compare-parse.js";

const execFileAsync = promisify(execFile);

const TIMEOUT_MS = 300_000;
/** 256 MiB of report text; a larger one fails the run instead of buffering. */
const MAX_OUTPUT_BYTES = 268_435_456;
const MS_PER_SECOND = 1000;
const ARCHIVE_DEPTH = 3;
/** A word of the version output that is the version: `8.30.1`, `v3.100.1`. */
const VERSION_WORD = /^v?\d+(?:\.\d+)+$/;
const GIT_DIR_REGEX = String.raw`(^|/)\.git/`;

export interface ToolRun {
  readonly label: string;
  readonly findings: readonly ObservedFinding[];
  readonly seconds: number;
}

export interface ToolVersions {
  readonly gitleaks: string;
  readonly trufflehog: string;
}

const versionOf = async (bin: string, args: readonly string[]): Promise<string> => {
  try {
    const { stdout, stderr } = await execFileAsync(bin, [...args], {
      timeout: TIMEOUT_MS,
    });
    const text = `${stdout}${stderr}`.trim();
    return text.split(/\s+/).find((word) => VERSION_WORD.test(word)) ?? text;
  } catch (error) {
    throw new Error(
      `${bin} is required for the comparison and was not found in PATH: ${String(error)}`,
      { cause: error },
    );
  }
};

/** Fails with the tool's name when either binary is missing. */
export const toolVersions = async (): Promise<ToolVersions> => ({
  gitleaks: await versionOf("gitleaks", ["version"]),
  trufflehog: await versionOf("trufflehog", ["--version"]),
});

const timed = async <T>(work: () => Promise<T>): Promise<{ value: T; seconds: number }> => {
  const started = performance.now();
  const value = await work();
  return {
    value,
    seconds: Math.round(performance.now() - started) / MS_PER_SECOND,
  };
};

export interface GitleaksRunOptions {
  readonly repoDir: string;
  readonly workDir: string;
  readonly label: string;
  readonly archiveDepth: number;
}

const gitleaksArgs = (reportPath: string, archiveDepth: number): string[] => [
  "dir",
  ".",
  "--no-banner",
  "--exit-code",
  "0",
  "--report-format",
  "json",
  "--report-path",
  reportPath,
  ...(archiveDepth > 0 ? ["--max-archive-depth", String(archiveDepth)] : []),
];

/** `gitleaks dir` with the default rules; `archiveDepth` 0 keeps the
 * default of no archive traversal. */
export const runGitleaks = async ({
  repoDir,
  workDir,
  label,
  archiveDepth,
}: GitleaksRunOptions): Promise<ToolRun> => {
  const reportPath = join(workDir, `gitleaks-${String(archiveDepth)}.json`);
  const { seconds } = await timed(() =>
    execFileAsync("gitleaks", gitleaksArgs(reportPath, archiveDepth), {
      cwd: repoDir,
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
    }),
  );
  return {
    label,
    seconds,
    findings: parseGitleaksReport(await readFile(reportPath, "utf8"), repoDir, "gitleaks"),
  };
};

/** `trufflehog filesystem` with every detector and no verification calls. */
export const runTrufflehog = async (
  repoDir: string,
  workDir: string,
  label: string,
): Promise<ToolRun> => {
  const excludePath = join(workDir, "trufflehog-exclude.txt");
  await writeFile(excludePath, `${GIT_DIR_REGEX}\n`, "utf8");
  const { value, seconds } = await timed(() =>
    execFileAsync(
      "trufflehog",
      [
        "filesystem",
        ".",
        "--json",
        "--no-verification",
        "--no-update",
        "--exclude-paths",
        excludePath,
      ],
      { cwd: repoDir, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES },
    ),
  );
  return {
    label,
    seconds,
    findings: parseTrufflehogReport(value.stdout, repoDir, "trufflehog"),
  };
};

export const GITLEAKS_ARCHIVE_DEPTH = ARCHIVE_DEPTH;
