import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  Finding,
  PiCoverageSummary,
  PiReportData,
  PiReviewProvenance,
  ResolvedScanConfig,
  ScanOutcome,
} from "@codescan/core";
import { vi } from "vitest";

import { createProgressPrinter } from "../../preflight/progress.js";
import { createMutableArray, type MutableArray } from "../../ui/lifecycle/mutable-collections.js";

const TECHNICAL_SKIP = "technical-skip";

export interface FinishRecord {
  readonly status: string;
  readonly summary: unknown;
}

export interface RunResult {
  readonly root: string;
  readonly finishes: MutableArray<FinishRecord>;
  readonly lines: MutableArray<string>;
}

const scanControl = vi.hoisted<{ config: unknown; outcome: unknown }>(() => ({
  config: undefined,
  outcome: undefined,
}));
export { scanControl };

const reportControl = vi.hoisted<{ payload: unknown }>(() => ({
  payload: undefined,
}));
export { reportControl };

export const roots = createMutableArray<string>();

export const configOf = (streams: readonly string[] = ["pi", "laya"]): ResolvedScanConfig => ({
  streams,
  maxFileBytes: 1024,
  concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
  cacheEnabled: false,
  cacheDir: join(tmpdir(), "code-scanner-cache"),
  reveal: false,
  noFail: false,
  allowCheckErrors: false,
  failOnSkip: false,
  piBatch: false,
  customDetectors: [],
});

export const piCoverage: PiCoverageSummary = {
  mode: "full",
  eligible: 1,
  selected: 1,
  checked: 1,
  notSelected: 0,
  errors: 0,
  technicalSkipped: 0,
  calls: 1,
};

export const provenance: PiReviewProvenance = {
  providerId: "gateway",
  modelId: "pi-model",
  modelRevision: "unknown",
  routeFingerprint: "unknown",
  detectorVersion: "pi@1",
  contractVersion: "pi-review-v1",
};

export const pi: PiReportData = {
  piCoverage,
  piProvenance: provenance,
};

export const reviewFinding: Finding = {
  id: "finding-1",
  paths: ["a.ts"],
  kind: "credential-secret",
  detectors: ["oss", "pi"],
  severity: "high",
  span: { startLine: 1, endLine: 1 },
  excerpt: "[masked]",
  confidence: "high",
  detectorVersion: "oss@1",
  piReviews: [
    {
      sourceId: "pi-0",
      findingId: "finding-1",
      sourceDetector: "oss",
      verdict: "confirm",
      reason: "supported",
      span: { startLine: 1, endLine: 1 },
      provenance,
    },
  ],
};

const outcomeCoverage = (): ScanOutcome["coverage"] =>
  ({
    pi: { checked: 1, skipped: 0, errors: 0 },
    agw: { checked: 1, skipped: 0, errors: 0 },
  }) as ScanOutcome["coverage"];

const outcomeFiles = (): ScanOutcome["files"] => [
  {
    path: "a.ts",
    verdict: "flagged",
    findingIds: [reviewFinding.id],
    piStatus: "checked",
    piReason: "full-mode",
    piSelectionReason: "full-mode",
  },
];

const outcomeProgress = (coverage: ScanOutcome["coverage"]): ScanOutcome["progress"] => ({
  done: 1,
  total: 1,
  pending: 0,
  perStream: coverage,
  phase: "done",
});

export const outcomeOf = (): ScanOutcome => {
  const coverage = outcomeCoverage();
  return {
    findings: [reviewFinding],
    files: outcomeFiles(),
    coverage,
    diagnostics: [],
    usage: { piTokens: { input: 8, output: 4 }, piCalls: 1, piAttempts: 1 },
    piCoverage,
    piProvenance: provenance,
    durationMs: 14,
    timings: { totalWallMs: 14, piCallMs: 7 },
    status: "completed",
    progress: outcomeProgress(coverage),
  };
};

export interface ProgressCase {
  readonly isTty: boolean;
  readonly done: number;
  readonly total: number;
  readonly expected: string;
}

export const PROGRESS_CASES: readonly ProgressCase[] = [
  { isTty: false, done: 0, total: 0, expected: "[done] 0/0 groups\n" },
  { isTty: false, done: 1, total: 1, expected: "[done] 1/1 group\n" },
  { isTty: false, done: 2, total: 2, expected: "[done] 2/2 groups\n" },
  { isTty: false, done: 0, total: 1, expected: "[done] 0/1 group\n" },
  { isTty: true, done: 0, total: 0, expected: "\r\u001B[K[done] 0/0 groups\n" },
  { isTty: true, done: 1, total: 1, expected: "\r\u001B[K[done] 1/1 group\n" },
  { isTty: true, done: 2, total: 2, expected: "\r\u001B[K[done] 2/2 groups\n" },
];

export const renderProgress = (isTty: boolean, done: number, total: number): string => {
  const output = createMutableArray<string>();
  const printer = createProgressPrinter((chunk) => output.push(chunk), isTty);
  printer.onProgress({
    ...outcomeOf().progress,
    done,
    total,
    pending: total - done,
  });
  return output.join("");
};

export interface NounCase {
  readonly findingCount: number;
  readonly fileCount: number;
  readonly expected: string;
}

export const NOUN_CASES: readonly NounCase[] = [
  { findingCount: 0, fileCount: 0, expected: "0 findings in 0 files" },
  { findingCount: 0, fileCount: 1, expected: "0 findings in 1 file" },
  { findingCount: 2, fileCount: 2, expected: "2 findings in 2 files" },
  { findingCount: 1, fileCount: 2, expected: "1 finding in 2 files" },
  { findingCount: 2, fileCount: 1, expected: "2 findings in 1 file" },
];

const nounFindings = (findingCount: number): Finding[] =>
  Array.from({ length: findingCount }, (_, index) => ({
    ...reviewFinding,
    id: `finding-${String(index + 1)}`,
    detectors: ["oss"],
    piReviews: [],
  }));

const nounFile = (
  index: number,
  findingCount: number,
  findings: Finding[],
): ScanOutcome["files"][number] => ({
  path: index === 0 ? "a.ts" : "b.ts",
  verdict: index === 0 && findingCount > 0 ? "flagged" : "clean",
  findingIds: index === 0 ? findings.map(({ id }) => id) : [],
  piStatus: TECHNICAL_SKIP,
  piReason: "pi-disabled",
});

const nounCoverage = (fileCount: number): ScanOutcome["coverage"] => ({
  agw: { checked: 0, skipped: 0, errors: 0 },
  pi: { checked: 0, skipped: 0, errors: 0 },
  oss: { checked: fileCount, skipped: 0, errors: 0 },
  laya: { checked: 0, skipped: 0, errors: 0 },
});

export const outcomeForNounCase = (findingCount: number, fileCount: number): ScanOutcome => {
  const findings = nounFindings(findingCount);
  const coverage = nounCoverage(fileCount);
  return {
    findings,
    files: Array.from({ length: fileCount }, (_, index) => nounFile(index, findingCount, findings)),
    coverage,
    diagnostics: [],
    usage: { piTokens: { input: 0, output: 0 }, piCalls: 0, piAttempts: 0 },
    durationMs: 14,
    timings: { totalWallMs: 14, piCallMs: 0 },
    status: "completed",
    progress: {
      done: fileCount,
      total: fileCount,
      pending: 0,
      perStream: coverage,
      phase: "done",
    },
  };
};

const excludedFileMarker = {
  piStatus: TECHNICAL_SKIP,
  piReason: "file-excluded",
} as const;

export const outcomeWithExcludedFiles = (base: ScanOutcome): ScanOutcome => ({
  ...base,
  files: [
    ...base.files,
    {
      path: "blob.bin",
      verdict: "skipped",
      reason: "binary",
      findingIds: [],
      ...excludedFileMarker,
    },
    {
      path: "link.ts",
      verdict: "skipped",
      reason: "symlink",
      findingIds: [],
      ...excludedFileMarker,
    },
  ],
});

export interface DisabledFile {
  readonly path: string;
  readonly verdict: "clean";
  readonly findingIds: readonly never[];
  readonly piStatus: typeof TECHNICAL_SKIP;
  readonly piReason: "pi-disabled";
}

export type DisabledOutcome = Omit<
  ScanOutcome,
  "findings" | "files" | "piCoverage" | "piProvenance"
> & {
  readonly findings: readonly never[];
  readonly files: readonly DisabledFile[];
  readonly piCoverage: undefined;
  readonly piProvenance: null;
};

export const disabledOutcome = (): DisabledOutcome => ({
  ...outcomeOf(),
  findings: [],
  files: [
    {
      path: "a.ts",
      verdict: "clean",
      findingIds: [],
      piStatus: TECHNICAL_SKIP,
      piReason: "pi-disabled",
    },
  ],
  piCoverage: undefined,
  piProvenance: null,
});

export const malformedWithoutPiMetadata = (): unknown => ({
  ...outcomeOf(),
  piCoverage: undefined,
  piProvenance: undefined,
});

export const malformedTriageReport = (): unknown => ({
  ...outcomeOf(),
  piCoverage: { ...piCoverage, mode: "triage", threshold: 0.3 },
});

export const malformedPiCounters = (): unknown => ({
  ...outcomeOf(),
  piCoverage: { ...piCoverage, technicalSkipped: 1 },
});

export interface PiSummary {
  readonly piCoverage: PiCoverageSummary;
  readonly piProvenance: PiReviewProvenance | null;
}

export interface PiReportPayload {
  readonly pi: PiReportData;
  readonly summary: PiSummary;
}

export interface HistorySummary {
  readonly pi?: PiReportData;
  readonly timings?: ScanOutcome["timings"];
}

export interface FindingsReport extends PiSummary {
  readonly findings: readonly Finding[];
  readonly files: readonly { piStatus?: string; piReason?: string }[];
}

export const jsonAt = async <T>(root: string, name: string): Promise<T> =>
  JSON.parse(await readFile(join(root, "report", name), "utf8")) as T;

export const readFindingsReport = (root: string): Promise<FindingsReport> =>
  jsonAt<FindingsReport>(root, "findings.json");

export const historySummaryOf = (
  finishes: MutableArray<FinishRecord>,
): HistorySummary | undefined => finishes[0]?.summary as HistorySummary | undefined;
