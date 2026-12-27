// Run-output stage (spec catalog-report): the report's findings.db
// snapshot is opened BEFORE the scan so onGroupCompleted persists each
// finished group incrementally — a killed run leaves a queryable partial
// result instead of nothing; writeRunReport then emits the artifacts and
// closes the scan row with the terminal status + summary.

import { performance } from "node:perf_hooks";

import type {
  CacheStore,
  Finding,
  OssTool,
  PiReportData,
  ResolvedScanConfig,
  ScanConfig,
  ScanDeps,
  ScanOutcome,
} from "@codescan/core";
import { listTrackedFiles, readFileItem, runScan } from "@codescan/core";
import { buildSummary, writeReport } from "@codescan/report";

import type { BaselineOptions } from "../baseline/scan-baseline.js";
import { baselineSuppressed } from "../baseline/scan-baseline.js";
import type { RunHistory } from "../central/history.js";
import type { RunHistorySummary } from "../central/run.js";
import type { BuiltDetectors } from "../detectors/wire-detectors.js";
import type { Io } from "../process/io.js";
import type { createProgressPrinter } from "../terminal/progress.js";
import { stripTerminalControl } from "../terminal/terminal-safe.js";
import { loadHtmlTemplate } from "../viewer-template.js";
import { assessCommand, commandStatus } from "./assessment.js";
import { isInsideDir } from "./report-paths.js";
import { piReportDataFrom } from "./run-report-pi.js";

/** Pure egress-warning list — shared by the CLI scan path and the UI
 * run paths (each emits through its own channel). */
const enabledEgressWarnings = (config: ResolvedScanConfig): readonly string[] => [
  ...(config.reveal
    ? [
        "warning: --reveal writes raw secret values into the report — handle the output dir as sensitive",
      ]
    : []),
];

export const warnEnabledEgress = (config: ResolvedScanConfig, io: Io): void => {
  enabledEgressWarnings(config).forEach((warning) => {
    io.err(`${warning}\n`);
  });
};

const defaultWarn = (line: string): void => {
  process.stderr.write(`${stripTerminalControl(line)}\n`);
};

/** Egress warnings for a UI scan start — same rules as the CLI path. */
export const warnUiEgress = (
  config: ResolvedScanConfig,
  warn: (line: string) => void = defaultWarn,
): void => {
  enabledEgressWarnings(config).forEach((line) => {
    warn(line);
  });
};

/** One-time run-input warnings — the same channel the egress warnings ride. */
export const warnInputNotices = (
  notices: readonly string[],
  warn: (line: string) => void = defaultWarn,
): void => {
  notices.forEach((line) => {
    warn(line);
  });
};

interface ExecuteScanInput {
  readonly targetDir: string;
  readonly config: ResolvedScanConfig;
  readonly built: BuiltDetectors;
  readonly cache: CacheStore;
  readonly configHash: string;
  readonly detectorVersions: readonly string[];
  readonly ossTools?: readonly OssTool[];
  readonly outDir: string;
  readonly history: RunHistory;
  readonly printer: ReturnType<typeof createProgressPrinter>;
  readonly controller: AbortController;
  readonly io: Io;
  /** `--baseline` keys and their digest: only the closing line counts the
   * findings they cover; the report, summary and history stay whole. */
  readonly baseline?: BaselineOptions | undefined;
}

interface ScanConfigOptions {
  readonly configHash: string;
  readonly ossTools?: readonly OssTool[] | undefined;
}

/** runScan config leg — the ScanConfig-shaped slice of a resolved config;
 * shared by the CLI and UI scan paths. */
export const scanConfigOf = (
  targetDir: string,
  config: ResolvedScanConfig,
  options: ScanConfigOptions,
): ScanConfig => ({
  targetDir,
  streams: config.streams,
  ...(options.ossTools === undefined ? {} : { ossTools: options.ossTools }),
  maxFileBytes: config.maxFileBytes,
  concurrency: config.concurrency,
  reveal: config.reveal,
  ...(config.maskEdge === undefined ? {} : { maskEdge: config.maskEdge }),
  cacheEnabled: config.cacheEnabled,
  configHash: options.configHash,
  ...(config.piMaxFiles === undefined ? {} : { piMaxFiles: config.piMaxFiles }),
});

const scanConfigFrom = (input: ExecuteScanInput): ScanConfig =>
  scanConfigOf(input.targetDir, input.config, {
    configHash: input.configHash,
    ...(input.ossTools === undefined ? {} : { ossTools: input.ossTools }),
  });

/** runScan deps leg — injected ports plus the history/printer callbacks. */
const scanDepsFrom = (input: ExecuteScanInput): ScanDeps => ({
  detectors: input.built.detectors,
  discovery: {
    list: async (dir) =>
      (await listTrackedFiles(dir)).filter((entry) => !isInsideDir(input.outDir, entry.absPath)),
  },
  fileSource: { read: (entry, opts) => readFileItem(entry, opts) },
  cache: input.cache,
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  signal: input.controller.signal,
  onProgress: (progress) => {
    input.printer.onProgress(progress);
    input.history.onProgress(progress);
  },
  onDiscoveredEntries: (entries) => {
    input.history.recordManifest(entries.map(({ path, mode }) => ({ path, mode })));
  },
  onReadPhaseHashes: input.history.recordManifestHashes,
  onGroupCompleted: input.history.onGroupCompleted,
  onReadPhaseVerdicts: input.history.onReadPhaseVerdicts,
  setTimer: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    // unref: a deadline guard must not hold the process open.
    timer.unref();
    return () => {
      clearTimeout(timer);
    };
  },
});

/** The outcome plus the findings `--baseline` covered (absent without it). */
export interface ExecutedScan {
  readonly assessment: ReturnType<typeof assessCommand>;
  readonly outcome: ScanOutcome;
  readonly suppressed?: number;
}

export const executeScan = async (input: ExecuteScanInput): Promise<ExecutedScan> => {
  const { baseline, config, io } = input;
  const outcome = await runScan(scanConfigFrom(input), scanDepsFrom(input));
  const suppressed = baselineSuppressed(outcome.findings, {
    reveal: config.reveal,
    baseline,
    io,
    ...(config.maskEdge === undefined ? {} : { maskEdge: config.maskEdge }),
  });
  const assessment = assessCommand(config.streams, outcome);
  await writeRunReport({
    assessment,
    outDir: input.outDir,
    targetDir: input.targetDir,
    findings: outcome.findings,
    outcome,
    config,
    configHash: input.configHash,
    detectorVersions: input.detectorVersions,
    history: input.history,
    io,
    ...(suppressed === undefined ? {} : { suppressed }),
  });
  return { outcome, assessment, ...(suppressed === undefined ? {} : { suppressed }) };
};

interface WriteRunReportInput {
  readonly assessment: ReturnType<typeof assessCommand>;
  readonly outDir: string;
  readonly targetDir: string;
  readonly findings: readonly Finding[];
  readonly outcome: ScanOutcome;
  readonly config: ResolvedScanConfig;
  readonly configHash: string;
  readonly detectorVersions: readonly string[];
  readonly history: RunHistory;
  readonly io: Io;
  /** Findings covered by `--baseline`; absent without the flag. */
  readonly suppressed?: number;
}

const countOf = (n: number, noun: string): string => `${String(n)} ${noun}${n === 1 ? "" : "s"}`;

/** The row central history and findings.db close with. */
const historySummaryOf = (
  summary: ReturnType<typeof buildSummary>,
  outcome: ScanOutcome,
  pi: PiReportData,
): RunHistorySummary => {
  const durationMs = summary.durationMs;
  return {
    durationMs: Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0,
    usage: summary.usage,
    pi,
    timings: outcome.timings,
    counts: {
      files: summary.counts.files,
      findings: summary.counts.findings,
      flagged: summary.counts.byVerdict.flagged ?? 0,
      clean: summary.counts.byVerdict.clean ?? 0,
      skipped: summary.counts.byVerdict.skipped ?? 0,
      errors: summary.counts.byVerdict.error ?? 0,
    },
  };
};

/** Post-scan stage: findings → summary → report artifacts → findings.db
 * scan-row close → console line. */
const writeRunReport = async (input: WriteRunReportInput): Promise<void> => {
  const pi = piReportDataFrom(input.outcome, input.config);
  const summary = buildSummary({
    target: input.targetDir,
    generatedAt: new Date().toISOString(),
    assessment: input.assessment,
    reveal: input.config.reveal,
    configHash: input.configHash,
    detectorVersions: input.detectorVersions,
    outcome: { ...input.outcome, findings: input.findings },
    pi,
  });
  await writeReport(input.outDir, {
    findings: input.findings,
    files: input.outcome.files,
    summary,
    htmlTemplate: await loadHtmlTemplate(),
    target: input.targetDir,
    pi,
    maskEdge: input.config.maskEdge,
  });
  input.history.finish(input.outcome.status, historySummaryOf(summary, input.outcome, pi));
  const suppressed =
    input.suppressed === undefined
      ? ""
      : `, ${countOf(input.suppressed, "finding")} suppressed by baseline`;
  input.io.out(
    `scan ${stripTerminalControl(commandStatus(input.assessment))}: ${countOf(input.findings.length, "finding")} in ${countOf(input.outcome.files.length, "file")} (${String(input.outcome.durationMs)}ms)${suppressed} → ${input.outDir}\n`,
  );
};
