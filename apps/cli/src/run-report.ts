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
import {
  createFilePiGateDecisionStore,
  listTrackedFiles,
  readFileItem,
  runScan,
} from "@codescan/core";
import { buildSummary, writeReport } from "@codescan/report";

import type { RunHistory } from "./central-history.js";
import type { RunHistorySummary } from "./central-run.js";
import type { Io } from "./io.js";
import { createProgressPrinter } from "./progress.js";
import { isInsideDir } from "./report-paths.js";
import { piReportDataFrom } from "./run-report-pi.js";
import type { BaselineOptions } from "./scan-baseline.js";
import { baselineSuppressed } from "./scan-baseline.js";
import { stripTerminalControl } from "./terminal-safe.js";
import { loadHtmlTemplate } from "./viewer-template.js";
import type { BuiltDetectors } from "./wire-detectors.js";

/** Pure egress-warning list — shared by the CLI scan path and the UI
 * run paths (each emits through its own channel). */
const enabledEgressWarnings = (
  config: ResolvedScanConfig,
): readonly string[] => [
  ...(config.reveal
    ? [
        "warning: --reveal writes raw secret values into the report — handle the output dir as sensitive",
      ]
    : []),
  ...(config.piGate === undefined || isLoopbackEndpoint(config.piGate.url)
    ? []
    : [
        `warning: the classifier gate sends the text of every scanned file to ${new URL(config.piGate.url).origin} — not to the loopback interface`,
      ]),
];

/** Loopback test on a resolved endpoint — the adapter builds URLs from the
 * same value, so the warning fires exactly when the text leaves the machine. */
const isLoopbackEndpoint = (raw: string): boolean => {
  try {
    const { hostname } = new URL(raw);
    return (
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]" ||
      hostname === "localhost"
    );
  } catch {
    return false;
  }
};

export const warnEnabledEgress = (config: ResolvedScanConfig, io: Io): void =>
  enabledEgressWarnings(config).forEach((warning) => io.err(`${warning}\n`));

const defaultWarn = (line: string): void => {
  process.stderr.write(`${stripTerminalControl(line)}\n`);
};

/** Egress warnings for a UI scan start — same rules as the CLI path. */
export const warnUiEgress = (
  config: ResolvedScanConfig,
  warn: (line: string) => void = defaultWarn,
): void => enabledEgressWarnings(config).forEach((line) => warn(line));

/** One-time gate-resolution warnings (spec pi-classifier-gate
 * "autodetection") — the same channel the egress warnings ride. */
export const warnGateNotices = (
  notices: readonly string[],
  warn: (line: string) => void = defaultWarn,
): void => notices.forEach((line) => warn(line));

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
  /** The gate state resolved at input time — reported in the outcome
   * unless the breaker flips it mid-run (spec pi-classifier-gate). */
  readonly piGateStatus?: ScanDeps["piGateStatus"];
  /** `--baseline` keys and their digest: only the closing line counts the
   * findings they cover; the report, summary and history stay whole. */
  readonly baseline?: BaselineOptions | undefined;
}

/** runScan config leg — the ScanConfig-shaped slice of a resolved config;
 * shared by the CLI and UI scan paths. */
export const scanConfigOf = (
  targetDir: string,
  config: ResolvedScanConfig,
  configHash: string,
  ossTools?: readonly OssTool[],
): ScanConfig => ({
  targetDir,
  streams: config.streams,
  ...(ossTools === undefined ? {} : { ossTools }),
  maxFileBytes: config.maxFileBytes,
  concurrency: config.concurrency,
  reveal: config.reveal,
  ...(config.maskEdge === undefined ? {} : { maskEdge: config.maskEdge }),
  cacheEnabled: config.cacheEnabled,
  configHash,
  ...(config.piMaxFiles === undefined ? {} : { piMaxFiles: config.piMaxFiles }),
  // The resolved gate object doubles as the runtime config: threshold
  // drives the selection, the identity fields key the decision cache.
  ...(config.piGate === undefined ? {} : { piGate: config.piGate }),
});

const scanConfigFrom = (input: ExecuteScanInput): ScanConfig =>
  scanConfigOf(input.targetDir, input.config, input.configHash, input.ossTools);

const gateDecisionsFor = (
  input: ExecuteScanInput,
): NonNullable<ScanDeps["piGateDecisions"]> =>
  createFilePiGateDecisionStore(input.config.cacheDir, (line) =>
    input.io.err(`warning: ${line}\n`),
  );

/** runScan deps leg — injected ports plus the history/printer callbacks. */
const scanDepsFrom = (input: ExecuteScanInput): ScanDeps => ({
  detectors: input.built.detectors,
  discovery: {
    list: async (dir) =>
      (await listTrackedFiles(dir)).filter(
        (entry) => !isInsideDir(input.outDir, entry.absPath),
      ),
  },
  fileSource: { read: (entry, opts) => readFileItem(entry, opts) },
  cache: input.cache,
  ...(input.built.piGate === undefined
    ? {}
    : {
        piGate: input.built.piGate,
        piGateDecisions: gateDecisionsFor(input),
      }),
  ...(input.piGateStatus === undefined
    ? {}
    : { piGateStatus: input.piGateStatus }),
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  signal: input.controller.signal,
  onProgress: (progress) => {
    input.printer.onProgress(progress);
    input.history.onProgress(progress);
  },
  onDiscoveredEntries: (entries) =>
    input.history.recordManifest(
      entries.map(({ path, mode }) => ({ path, mode })),
    ),
  onReadPhaseHashes: input.history.recordManifestHashes,
  onGroupCompleted: input.history.onGroupCompleted,
  onReadPhaseVerdicts: input.history.onReadPhaseVerdicts,
  setTimer: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    // unref: a deadline guard must not hold the process open.
    timer.unref();
    return () => clearTimeout(timer);
  },
});

/** The outcome plus the findings `--baseline` covered (absent without it). */
export interface ExecutedScan {
  readonly outcome: ScanOutcome;
  readonly suppressed?: number;
}

export const executeScan = async (
  input: ExecuteScanInput,
): Promise<ExecutedScan> => {
  const { baseline, config, io } = input;
  const outcome = await runScan(scanConfigFrom(input), scanDepsFrom(input));
  const suppressed = baselineSuppressed(
    outcome.findings,
    config.reveal,
    baseline,
    io,
    config.maskEdge,
  );
  await writeRunReport({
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
  return suppressed === undefined ? { outcome } : { outcome, suppressed };
};

interface WriteRunReportInput {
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

const countOf = (n: number, noun: string): string =>
  `${n} ${noun}${n === 1 ? "" : "s"}`;

/** The row central history and findings.db close with — the gate status
 * + usage travel under the same block summary.json carries (spec
 * pi-classifier-gate). */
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
    ...(summary.piGate === undefined ? {} : { piGate: summary.piGate }),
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
    exitReason: input.outcome.status === "completed" ? "completed" : "aborted",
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
  input.history.finish(
    input.outcome.status,
    historySummaryOf(summary, input.outcome, pi),
  );
  const suppressed =
    input.suppressed === undefined
      ? ""
      : `, ${countOf(input.suppressed, "finding")} suppressed by baseline`;
  input.io.out(
    `scan ${input.outcome.status}: ${countOf(input.findings.length, "finding")} in ${countOf(input.outcome.files.length, "file")} (${input.outcome.durationMs}ms)${suppressed} → ${input.outDir}\n`,
  );
};
