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
import { createNullCacheStore } from "@codescan/core";
import { expect, vi } from "vitest";

import type { RunHistory } from "../../central/history.js";
import type { Io } from "../../exit-code/io.js";
import { createProgressPrinter } from "../../preflight/progress.js";
import { createMutableArray, type MutableArray } from "../../ui/lifecycle/mutable-collections.js";
import { executeScan } from "../run-report.js";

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

export const outcomeCoverage = (): ScanOutcome["coverage"] =>
  ({
    pi: { checked: 1, skipped: 0, errors: 0 },
    agw: { checked: 1, skipped: 0, errors: 0 },
  }) as ScanOutcome["coverage"];

export const outcomeFiles = (): ScanOutcome["files"] => [
  {
    path: "a.ts",
    verdict: "flagged",
    findingIds: [reviewFinding.id],
    piStatus: "checked",
    piReason: "full-mode",
    piSelectionReason: "full-mode",
  },
];

export const outcomeProgress = (coverage: ScanOutcome["coverage"]): ScanOutcome["progress"] => ({
  done: 1,
  total: 1,
  pending: 0,
  perStream: coverage,
  phase: "done",
});

export const jsonAt = async <T>(root: string, name: string): Promise<T> =>
  JSON.parse(await readFile(join(root, "report", name), "utf8")) as T;

interface ProgressCase {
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

export async function caseSetup0012(
  root: string,
): Promise<{ piCoverage: PiCoverageSummary; piProvenance: PiReviewProvenance | null }> {
  return await jsonAt<{
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
  }>(root, "findings.json");
}

export function caseStep0013(
  findings: { piCoverage: PiCoverageSummary; piProvenance: PiReviewProvenance | null },
  disabledOutcome: SplitType0002,
): void {
  expect(findings).toEqual({
    schemaVersion: 2,
    findings: [],
    files: disabledOutcome.files,
    piCoverage: {
      mode: "full",
      eligible: 0,
      selected: 0,
      checked: 0,
      notSelected: 0,
      errors: 0,
      technicalSkipped: 0,
      calls: 0,
    },
    piProvenance: null,
  });
}

export const caseConst0008: {
  readonly piStatus: "technical-skip";
  readonly piReason: "file-excluded";
} = {
  piStatus: "technical-skip",
  piReason: "file-excluded",
} as const;

export function caseSetup0009(
  base: ScanOutcome,
  excluded: { readonly piStatus: "technical-skip"; readonly piReason: "file-excluded" },
): ScanOutcome {
  return {
    ...base,
    files: [
      ...base.files,
      {
        path: "blob.bin",
        verdict: "skipped",
        reason: "binary",
        findingIds: [],
        ...excluded,
      },
      {
        path: "link.ts",
        verdict: "skipped",
        reason: "symlink",
        findingIds: [],
        ...excluded,
      },
    ],
  };
}

export function caseStep0010(
  findings: { piCoverage: PiCoverageSummary },
  finishes: MutableArray<{ status: string; summary: unknown }>,
): void {
  expect(findings.piCoverage).toEqual(piCoverage);
  expect(finishes[0]?.status).toBe("completed");
}

export async function caseSetup0003(root: string): Promise<{
  piCoverage: PiCoverageSummary;
  piProvenance: PiReviewProvenance | null;
  findings: readonly Finding[];
  files: readonly { piStatus?: string; piReason?: string }[];
}> {
  return await jsonAt<{
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
    findings: readonly Finding[];
    files: readonly { piStatus?: string; piReason?: string }[];
  }>(root, "findings.json");
}

export async function caseSetup0004(
  root: string,
): Promise<{ piCoverage: PiCoverageSummary; piProvenance: PiReviewProvenance | null }> {
  return await jsonAt<{
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
  }>(root, "summary.json");
}

export function caseSetup0006(
  finishes: MutableArray<{ status: string; summary: unknown }>,
): { pi?: PiReportData; timings?: ScanOutcome["timings"] } | undefined {
  return finishes[0]?.summary as
    { pi?: PiReportData; timings?: ScanOutcome["timings"] } | undefined;
}

interface SplitStep0001Context {
  readonly root: string;
  readonly config: ResolvedScanConfig;
  readonly outDir: string;
  readonly history: RunHistory;
  readonly io: Io;
  readonly finishes: MutableArray<{ status: string; summary: unknown }>;
  readonly lines: MutableArray<string>;
}

export async function splitStep0001(splitContext: SplitStep0001Context): Promise<{
  readonly root: string;
  readonly finishes: MutableArray<{ status: string; summary: unknown }>;
  readonly lines: MutableArray<string>;
}> {
  const { root, config, outDir, history, io, finishes, lines } = splitContext;
  await executeScan({
    targetDir: join(root, "target"),
    config,
    built: { detectors: [], close: () => Promise.resolve() },
    cache: createNullCacheStore(),
    configHash: "config-hash",
    detectorVersions: ["pi@1", "laya@1"],
    outDir,
    history,
    printer: createProgressPrinter(io.out, false),
    controller: new AbortController(),
    io,
  });
  return { root, finishes, lines };
}

export interface SplitStep0003Context {
  readonly isTty: boolean;
  readonly done: number;
  readonly total: number;
  readonly expected: string;
}

export interface SplitStep0004Context {
  readonly findings: {
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
    findings: readonly Finding[];
    files: readonly { piStatus?: string; piReason?: string }[];
  };
  readonly summary: { piCoverage: PiCoverageSummary; piProvenance: PiReviewProvenance | null };
  readonly payload: {
    pi: PiReportData;
    summary: { piCoverage: PiCoverageSummary; piProvenance: PiReviewProvenance | null };
  };
  readonly historySummary: { pi?: PiReportData; timings?: ScanOutcome["timings"] } | undefined;
  readonly finishes: MutableArray<{ status: string; summary: unknown }>;
}

export interface SplitStep0005Context {
  readonly root: string;
  readonly config: ResolvedScanConfig;
  readonly outDir: string;
  readonly history: RunHistory;
  readonly finishes: MutableArray<{ status: string; summary: unknown }>;
}

export interface SplitType0001 {
  findings: never[];
  files: {
    path: string;
    verdict: string;
    findingIds: never[];
    piStatus: string;
    piReason: string;
  }[];
  piCoverage: undefined;
  piProvenance: null;
  coverage: Readonly<
    Record<import("@codescan/core").DetectorId, import("@codescan/core").StreamCoverage>
  >;
  diagnostics: readonly import("@codescan/core").FileDiagnostic[];
  usage: import("@codescan/core").ScanUsage;
  durationMs: number;
  timings: import("@codescan/core").ScanTimings;
  status: import("@codescan/core").ScanStatus;
  progress: import("@codescan/core").ScanProgress;
}

interface SplitType0002 {
  findings: never[];
  files: {
    path: string;
    verdict: string;
    findingIds: never[];
    piStatus: string;
    piReason: string;
  }[];
  piCoverage: undefined;
  piProvenance: null;
  coverage: Readonly<
    Record<import("@codescan/core").DetectorId, import("@codescan/core").StreamCoverage>
  >;
  diagnostics: readonly import("@codescan/core").FileDiagnostic[];
  usage: import("@codescan/core").ScanUsage;
  durationMs: number;
  timings: import("@codescan/core").ScanTimings;
  status: import("@codescan/core").ScanStatus;
  progress: import("@codescan/core").ScanProgress;
}

type SplitObject0001Type = Pick<
  ScanOutcome,
  "coverage" | "diagnostics" | "usage" | "durationMs" | "timings" | "status" | "progress"
>;

export function splitObject0001(
  coverage: {
    agw: { checked: number; skipped: number; errors: number };
    pi: { checked: number; skipped: number; errors: number };
    oss: { checked: number; skipped: number; errors: number };
    laya: { checked: number; skipped: number; errors: number };
  },
  fileCount: number,
): SplitObject0001Type {
  return {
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
}

type SplitArray0001Type = readonly { findingCount: number; fileCount: number; expected: string }[];

export function splitArray0001(): SplitArray0001Type {
  return [
    { findingCount: 0, fileCount: 0, expected: "0 findings in 0 files" },
    { findingCount: 0, fileCount: 1, expected: "0 findings in 1 file" },
    { findingCount: 2, fileCount: 2, expected: "2 findings in 2 files" },
    { findingCount: 1, fileCount: 2, expected: "1 finding in 2 files" },
    { findingCount: 2, fileCount: 1, expected: "2 findings in 1 file" },
  ];
}

type SplitObject0002Type = Pick<
  {
    path: string;
    verdict: "flagged" | "clean";
    findingIds: string[];
    piStatus: "technical-skip";
    piReason: "pi-disabled";
  },
  "path" | "verdict" | "findingIds" | "piStatus" | "piReason"
>;

export function splitObject0002(
  index: number,
  findingCount: number,
  findings: Finding[],
): SplitObject0002Type {
  return {
    path: index === 0 ? "a.ts" : "b.ts",
    verdict: index === 0 && findingCount > 0 ? "flagged" : "clean",
    findingIds: index === 0 ? findings.map(({ id }) => id) : [],
    piStatus: "technical-skip",
    piReason: "pi-disabled",
  };
}

type SplitObject0003Type = Pick<
  {
    agw: { checked: number; skipped: number; errors: number };
    pi: { checked: number; skipped: number; errors: number };
    oss: { checked: number; skipped: number; errors: number };
    laya: { checked: number; skipped: number; errors: number };
  },
  "agw" | "pi" | "oss" | "laya"
>;

export function splitObject0003(fileCount: number): SplitObject0003Type {
  return {
    agw: { checked: 0, skipped: 0, errors: 0 },
    pi: { checked: 0, skipped: 0, errors: 0 },
    oss: { checked: fileCount, skipped: 0, errors: 0 },
    laya: { checked: 0, skipped: 0, errors: 0 },
  };
}

export interface SplitStep0024Context {
  readonly fileCount: number;
  readonly findings: Finding[];
  readonly findingCount: number;
  readonly expected: string;
}
