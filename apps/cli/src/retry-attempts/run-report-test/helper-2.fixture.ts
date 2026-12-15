import { mkdir, mkdtemp } from "node:fs/promises";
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
import { expect, it } from "vitest";

import type { RunHistory } from "../../central/history.js";
import type { Io } from "../../exit-code/io.js";
import { createProgressPrinter } from "../../preflight/progress.js";
import { setField } from "../../test-utils/async-fixture/mutable-fixture.js";
import { createMutableArray, type MutableArray } from "../../ui/lifecycle/mutable-collections.js";
import type {
  SplitStep0003Context,
  SplitStep0004Context,
  SplitStep0005Context,
  SplitStep0024Context,
  SplitType0001,
} from "./helper-1.fixture.js";
import {
  caseConst0008,
  caseSetup0009,
  caseSetup0012,
  caseStep0010,
  caseStep0013,
  configOf,
  jsonAt,
  outcomeCoverage,
  outcomeFiles,
  outcomeProgress,
  pi,
  piCoverage,
  provenance,
  reviewFinding,
  roots,
  scanControl,
  splitObject0001,
  splitObject0002,
  splitObject0003,
  splitStep0001,
} from "./helper-1.fixture.js";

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

export const run = async (
  config: ResolvedScanConfig,
  outcome: unknown,
): Promise<{
  readonly root: string;
  readonly finishes: MutableArray<{ status: string; summary: unknown }>;
  readonly lines: MutableArray<string>;
}> => {
  const root = await mkdtemp(join(tmpdir(), "code-scanner-run-report-"));
  roots.push(root);
  const outDir = join(root, "report");
  await mkdir(outDir);
  setField(scanControl, "outcome", outcome);
  const finishes = createMutableArray<{ status: string; summary: unknown }>();
  const history: RunHistory = {
    onProgress: () => undefined,
    onGroupCompleted: () => undefined,
    onReadPhaseVerdicts: () => undefined,
    recordManifest: () => undefined,
    recordManifestHashes: () => undefined,
    finish: (status, summary) => finishes.push({ status, summary }),
    close: () => undefined,
  };
  return splitStep0005({ root, config, outDir, history, finishes });
};

function caseSetup0011(): SplitType0001 {
  return {
    ...outcomeOf(),
    findings: [],
    files: [
      {
        path: "a.ts",
        verdict: "clean",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "pi-disabled",
      },
    ],
    piCoverage: undefined,
    piProvenance: null,
  };
}

export function caseStep0007(
  context: Readonly<{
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
  }>,
): void {
  const { findings, summary, payload, historySummary, finishes } = context;
  splitStep0004({ findings, summary, payload, historySummary, finishes });
}

async function splitStep0002(outcome: ScanOutcome, expected: string): Promise<void> {
  const { root, lines } = await run(configOf(["oss"]), outcome);
  expect(lines.join("")).toBe(`scan completed: ${expected} (14ms) → ${join(root, "report")}\n`);
}

export function splitStep0003(splitContext: SplitStep0003Context): void {
  const { isTty, done, total, expected } = splitContext;
  const output = createMutableArray<string>();
  const printer = createProgressPrinter((chunk) => output.push(chunk), isTty);
  printer.onProgress({
    ...outcomeOf().progress,
    done,
    total,
    pending: total - done,
  });
  expect(output.join("")).toBe(expected);
}

function splitStep0004(splitContext: SplitStep0004Context): void {
  const { findings, summary, payload, historySummary, finishes } = splitContext;
  expect(findings).toMatchObject({
    piCoverage,
    piProvenance: provenance,
    findings: [{ piReviews: reviewFinding.piReviews }],
    files: [{ piStatus: "checked", piReason: "full-mode" }],
  });
  expect(summary).toEqual({ ...payload.summary });
  expect(payload.pi).toEqual(pi);
  expect(payload.summary.piCoverage).toBe(payload.pi.piCoverage);
  expect(payload.summary.piProvenance).toBe(payload.pi.piProvenance);
  expect(historySummary).toMatchObject({
    pi,
    timings: outcomeOf().timings,
  });
  expect(historySummary?.pi).toBe(payload.pi);
  expect(finishes[0]?.status).toBe("completed");
}

function splitStep0005(splitContext: SplitStep0005Context): Promise<{
  readonly root: string;
  readonly finishes: MutableArray<{ status: string; summary: unknown }>;
  readonly lines: MutableArray<string>;
}> {
  const { root, config, outDir, history, finishes } = splitContext;
  const lines = createMutableArray<string>();
  const io: Io = {
    out: (line) => lines.push(line),
    err: () => undefined,
    env: {},
    isTty: false,
  };
  return splitStep0001({ root, config, outDir, history, io, finishes, lines });
}

async function splitStep0006(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0002(outcome, expected);
}

async function splitStep0007(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0006(outcome, expected);
}

async function splitStep0008(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0007(outcome, expected);
}

async function splitStep0009(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0008(outcome, expected);
}

async function splitStep0010(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0009(outcome, expected);
}

async function splitStep0011(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0010(outcome, expected);
}

async function splitStep0012(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0011(outcome, expected);
}

async function splitStep0013(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0012(outcome, expected);
}

async function splitStep0014(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0013(outcome, expected);
}

async function splitStep0015(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0014(outcome, expected);
}

async function splitStep0016(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0015(outcome, expected);
}

async function splitStep0017(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0016(outcome, expected);
}

async function splitStep0018(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0017(outcome, expected);
}

async function splitStep0019(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0018(outcome, expected);
}

async function splitStep0020(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0019(outcome, expected);
}

async function splitStep0021(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0020(outcome, expected);
}

async function splitStep0022(outcome: ScanOutcome, expected: string): Promise<void> {
  await splitStep0021(outcome, expected);
}

function splitStep0023(): void {
  it("keeps read-phase exclusions out of the Pi counter check", async () => {
    const excluded = caseConst0008;
    const base = outcomeOf();
    const outcome = caseSetup0009(base, excluded);
    const { root, finishes } = await run(configOf(), outcome);
    const findings = await jsonAt<{ piCoverage: PiCoverageSummary }>(root, "findings.json");
    caseStep0010(findings, finishes);
  });
  it("emits an explicit zero Pi state for disabled runs ", async () => {
    const disabledOutcome = caseSetup0011();
    const { root } = await run(configOf(["laya"]), disabledOutcome);
    const findings = await caseSetup0012(root);
    caseStep0013(findings, disabledOutcome);
  });
}

export async function splitStep0024(splitContext: SplitStep0024Context): Promise<void> {
  const { fileCount, findings, findingCount, expected } = splitContext;
  const coverage = {
    ...splitObject0003(fileCount),
  };
  const outcome: ScanOutcome = {
    findings,
    files: Array.from({ length: fileCount }, (_, index) => ({
      ...splitObject0002(index, findingCount, findings),
    })),
    ...splitObject0001(coverage, fileCount),
  };
  await splitStep0022(outcome, expected);
}

function splitStep0025(): void {
  it("fails closed when Pi counters do not match per-file states", async () => {
    const malformed = {
      ...outcomeOf(),
      piCoverage: { ...piCoverage, technicalSkipped: 1 },
    };
    await expect(run(configOf(), malformed)).rejects.toThrow(
      "scan: Pi report metadata is inconsistent",
    );
  });
  splitStep0023();
}

function splitStep0026(): void {
  it("fails closed when the Pi report is not in full mode", async () => {
    const malformed = {
      ...outcomeOf(),
      piCoverage: { ...piCoverage, mode: "triage", threshold: 0.3 },
    };
    await expect(run(configOf(), malformed)).rejects.toThrow(
      "scan: Pi report metadata is inconsistent",
    );
  });
  splitStep0025();
}

export function splitStep0027(): void {
  it("fails closed when an enabled Pi scan lacks report metadata", async () => {
    const config = configOf();
    const malformed = {
      ...outcomeOf(),
      piCoverage: undefined,
      piProvenance: undefined,
    };
    await expect(run(config, malformed)).rejects.toThrow(
      "scan: required Pi report metadata unavailable",
    );
  });
  splitStep0026();
}
