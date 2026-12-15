import { rm } from "node:fs/promises";

import type { HistoryStore, ScanRecord } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { expect, vi } from "vitest";

import { setCell } from "../../scan-command/state-cell.js";
import {
  activeEnv,
  completedGroup,
  fingerprint,
  request,
} from "../../test-utils/async-fixture/central-history.fixture.js";
import { storedResultsForScan } from "../../ui/resume/resume.js";
import { beginCentralRun, type RunHistorySummary } from "../run.js";

function caseSetup0003(
  current: import("../../preflight/request-fingerprint.js").RequestFingerprint,
  oldV1Fingerprint: "3b43e7f977287bfee67e4b6fb077ce1221bc4188abc9939fe79de0b723bd7468",
): ScanRecord {
  return {
    id: "legacy-v1-scan",
    targetDir: "/repo",
    headSha: "head",
    startedAt: 1,
    finishedAt: 2,
    status: "stopped-manual",
    streams: current.request.streams,
    configHash: oldV1Fingerprint,
    reveal: false,
    progressDone: 1,
    progressTotal: 1,
    summary: null,
    request: current.request,
    progress: undefined,
    streamState: undefined,
  };
}

function caseSetup0004(
  readStoredResults: import("vitest").Mock<() => Map<string, { findings: never[] }>>,
): HistoryStore {
  return {
    storedResultsForStream: readStoredResults,
  } as unknown as HistoryStore;
}

function caseStep0005(
  context: Readonly<{
    readonly legacyScan: ScanRecord;
    readonly current: import("../../preflight/request-fingerprint.js").RequestFingerprint;
    readonly store: HistoryStore;
    readonly readStoredResults: import("vitest").Mock<() => Map<string, { findings: never[] }>>;
  }>,
): void {
  const { legacyScan, current, store, readStoredResults } = context;
  expect(() => storedResultsForScan(legacyScan, current, store)).toThrow(
    expect.objectContaining({ details: { reason: "config-hash" } }),
  );
  expect(readStoredResults).not.toHaveBeenCalled();
}

function splitStep0001(run: import("../run.js").CentralRun, summary: RunHistorySummary): void {
  run.openScan({
    targetDir: "/repo",
    streams: ["pi"],
    configHash: "summary-fingerprint",
    reveal: false,
    total: 1,
    startedAt: 100,
    request: { ...request, streams: ["pi"] },
  });
  run.finish("completed", summary);
}

export function splitStep0002(
  firstRunId: import("../../scan-command/state-cell.js").StateCell<number>,
  first: import("../run.js").CentralRun,
): void {
  setCell(
    firstRunId,
    first.openScan({
      targetDir: "/repo",
      streams: ["oss"],
      configHash: "resume-fingerprint",
      reveal: false,
      total: 1,
      startedAt: 100,
      request,
    }),
  );
  first.finish("completed", undefined);
}

async function splitStep0003(path: string, root: string): Promise<void> {
  const reader = openHistory(path);
  try {
    const runs = reader.scanRuns("crash-scan");
    expect(runs.map((run) => run.status)).toEqual(["failed", "completed"]);
    expect(runs[0]?.detail).toEqual({ interrupted: "owner-lease-stale" });
    // The committed group's key survived the crash — the orchestrator
    // skips it; only the unfinished group was re-emitted.
    expect(reader.completedKeys("crash-scan")).toEqual(
      new Set([`${"a".repeat(64)}|oss`, `${"b".repeat(64)}|oss`]),
    );
    expect(reader.findings("crash-scan")).toHaveLength(1);
    expect(reader.files("crash-scan")).toHaveLength(2);
    expect(reader.getScan("crash-scan")?.status).toBe("completed");
  } finally {
    reader.close();
    await rm(root, { recursive: true, force: true });
  }
}

export interface SplitStep0004Context {
  readonly reader: HistoryStore;
  readonly summary: (piCalls: number) => {
    durationMs: number;
    usage: { piCalls: number; piAttempts: number; piTokens: { input: number; output: number } };
    counts: {
      files: number;
      findings: number;
      flagged: number;
      clean: number;
      skipped: number;
      errors: number;
    };
  };
  readonly completedRunId: import("../../scan-command/state-cell.js").StateCell<number>;
  readonly root: string;
}

export type StreamCaseItem =
  | { readonly streamKey: "oss:fio"; readonly coverage: "oss" }
  | { readonly streamKey: "oss:gitleaks"; readonly coverage: "oss" }
  | { readonly streamKey: "oss:future"; readonly coverage: "oss:future" }
  | { readonly streamKey: "agw"; readonly coverage: "agw" }
  | { readonly streamKey: "custom-http"; readonly coverage: "custom-http" };

export async function splitStep0006(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  const run = beginCentralRun(openHistory(path), new AbortController(), "summary-scan");
  try {
    splitStep0001(run, summary);
  } finally {
    run.close();
  }
  const reader = openHistory(path);
  try {
    expect(reader.getScan("summary-scan")?.summary).toEqual(summary);
  } finally {
    reader.close();
    await rm(root, { recursive: true, force: true });
  }
}

export async function splitStep0007(
  path: string,
  firstRunId: import("../../scan-command/state-cell.js").StateCell<number>,
  root: string,
): Promise<void> {
  const reader = openHistory(path);
  try {
    expect(reader.getScan("resume-scan")?.status).toBe("completed");
    expect(reader.scanRuns("resume-scan").map((run) => run.id)).toEqual([
      firstRunId.get(),
      expect.any(Number),
    ]);
  } finally {
    reader.close();
    await rm(root, { recursive: true, force: true });
  }
}

export async function splitStep0008(path: string, root: string): Promise<void> {
  await splitStep0003(path, root);
}

export interface SplitStep0009Context {
  readonly path: string;
  readonly summary: (piCalls: number) => {
    durationMs: number;
    usage: { piCalls: number; piAttempts: number; piTokens: { input: number; output: number } };
    counts: {
      files: number;
      findings: number;
      flagged: number;
      clean: number;
      skipped: number;
      errors: number;
    };
  };
  readonly completedRunId: import("../../scan-command/state-cell.js").StateCell<number>;
  readonly root: string;
}

export function splitStep0010(
  run: import("../run.js").CentralRun,
  withExistingFile: boolean,
): void {
  try {
    run.openScan({
      targetDir: "/repo",
      streams: [],
      configHash: "stream-key-fingerprint",
      reveal: false,
      total: 0,
      startedAt: 100,
      request: { ...request, streams: [] },
    });
    if (withExistingFile) {
      run.onGroupCompleted(completedGroup("masked existing finding"));
    }
    run.finish("completed", undefined);
  } finally {
    run.close();
  }
}

export interface SplitStep0013Context {
  readonly completedRunId: import("../../scan-command/state-cell.js").StateCell<number>;
  readonly added: import("../run.js").CentralRun;
  readonly summary: (piCalls: number) => {
    durationMs: number;
    usage: { piCalls: number; piAttempts: number; piTokens: { input: number; output: number } };
    counts: {
      files: number;
      findings: number;
      flagged: number;
      clean: number;
      skipped: number;
      errors: number;
    };
  };
  readonly path: string;
  readonly root: string;
}

export function splitStep0014(
  runId: import("../../scan-command/state-cell.js").StateCell<number>,
  streamRun: import("../run.js").CentralRun,
  item:
    | { readonly streamKey: "oss:fio"; readonly coverage: "oss" }
    | { readonly streamKey: "oss:gitleaks"; readonly coverage: "oss" }
    | { readonly streamKey: "oss:future"; readonly coverage: "oss:future" }
    | { readonly streamKey: "agw"; readonly coverage: "agw" }
    | { readonly streamKey: "custom-http"; readonly coverage: "custom-http" },
): void {
  setCell(
    runId,
    streamRun.openStreamRun({
      streamKey: item.streamKey,
      detectorFp: `${item.streamKey}@1.0.0`,
      inputFp: `${item.streamKey}-input`,
      startedAt: 200,
    }),
  );
  if (item.streamKey === "oss:fio") {
    streamRun.mergeStreamSkipped("oss", ["src/a.ts"]);
  }
  streamRun.finish("completed", undefined);
}

export function splitStep0017(
  initial: import("../run.js").CentralRun,
  summary: (piCalls: number) => {
    durationMs: number;
    usage: { piCalls: number; piAttempts: number; piTokens: { input: number; output: number } };
    counts: {
      files: number;
      findings: number;
      flagged: number;
      clean: number;
      skipped: number;
      errors: number;
    };
  },
): void {
  initial.openScan({
    targetDir: "/repo",
    streams: ["oss"],
    configHash: "stream-fingerprint",
    reveal: false,
    total: 0,
    startedAt: 100,
    request,
  });
  initial.onGroupCompleted(completedGroup("masked test value"));
  initial.finish("completed", summary(0));
}

export function splitStep0018(path: string): void {
  const reader = openHistory(path);
  try {
    expect(reader.getScan("stopped-oss-stream")?.streams).toEqual([]);
    expect(reader.scanRuns("stopped-oss-stream")[1]).toMatchObject({
      kind: "stream",
      streamKey: "oss:gitleaks",
      status: "stopped-manual",
    });
  } finally {
    reader.close();
  }
}

export interface SplitStep0024Context {
  readonly index: number;
  readonly startScan: (scanId: string, withExistingFile?: boolean) => void;
  readonly item:
    | { readonly streamKey: "oss:fio"; readonly coverage: "oss" }
    | { readonly streamKey: "oss:gitleaks"; readonly coverage: "oss" }
    | { readonly streamKey: "oss:future"; readonly coverage: "oss:future" }
    | { readonly streamKey: "agw"; readonly coverage: "agw" }
    | { readonly streamKey: "custom-http"; readonly coverage: "custom-http" };
  readonly path: string;
}

export interface SplitStep0027Context {
  readonly cases: readonly [
    { readonly streamKey: "oss:fio"; readonly coverage: "oss" },
    { readonly streamKey: "oss:gitleaks"; readonly coverage: "oss" },
    { readonly streamKey: "oss:future"; readonly coverage: "oss:future" },
    { readonly streamKey: "agw"; readonly coverage: "agw" },
    { readonly streamKey: "custom-http"; readonly coverage: "custom-http" },
  ];
  readonly startScan: (scanId: string, withExistingFile?: boolean) => void;
  readonly path: string;
  readonly root: string;
}

export interface SplitObject0001Type {
  readonly mode: "triage";
  readonly threshold: number;
  readonly eligible: number;
  readonly selected: number;
  readonly checked: number;
  readonly notSelected: number;
  readonly errors: number;
  readonly technicalSkipped: number;
  readonly calls: number;
}

export type SplitObject0002Type = Pick<
  import("../../../../../packages/core/src/application/scan-stream-control/scan-types.js").DedupeGroup,
  "members" | "paths"
>;

export type SplitObject0003Type = Pick<RunHistorySummary, "pi" | "timings">;

export type SplitObject0004Type = Pick<
  Omit<import("@codescan/history").OpenScanInput, "id" | "request"> & {
    readonly request: import("@codescan/history").ScanRequestSnapshot;
  },
  "targetDir" | "streams" | "configHash" | "reveal" | "total" | "startedAt" | "request"
>;

export type SplitObject0005Type = Pick<
  import("../../../../../packages/core/src/application/scan-stream-control/scan-types.js").GroupScan,
  "findings" | "errorCode" | "diagnostics" | "usageByDetector" | "piCalled" | "perStream"
>;

export type SplitObject0006Type = Pick<
  import("@codescan/core").GroupCompleted,
  "scan" | "resumeKeys"
>;

export interface SplitStep0052Context {
  readonly path: string;
  readonly first: import("../run.js").CentralRun;
  readonly firstRunId: number;
  readonly root: string;
}

export function splitStep0055(): void {
  const oldV1Fingerprint = "3b43e7f977287bfee67e4b6fb077ce1221bc4188abc9939fe79de0b723bd7468";
  const current = fingerprint(activeEnv);
  const legacyScan = caseSetup0003(current, oldV1Fingerprint);
  const cleanResults = new Map([[`${"a".repeat(64)}|oss`, { findings: [] }]]);
  const readStoredResults = vi.fn(() => cleanResults);
  const store = caseSetup0004(readStoredResults);
  caseStep0005({ legacyScan, current, store, readStoredResults });
}
