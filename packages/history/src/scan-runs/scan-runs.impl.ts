// Method bodies of createScanRuns — each fenced write runs inside the
// same BEGIN IMMEDIATE transaction as its ownership check (see
// scan-runs.ts). The factory wires statements + deps into a ScanRunsCtx
// and returns the api object built here.

import type { DatabaseSync } from "node:sqlite";

import type { DetectorId } from "@codescan/core";

import type { RunLock } from "../database/run-lock.js";
import { inWriteTransaction } from "../database/run-lock.js";
import type { HistoryStore } from "../history-store.js";
import type {
  FinishScanArgs,
  FinishScanOpts,
  FinishScanRunOpts,
  OpenScanInput,
  OpenStreamRunArgs,
  OpenStreamRunOpts,
  ResumeScanOpts,
  ScanFinishStatus,
  ScanRecord,
  ScanRequestSnapshot,
  UpdateProgressArgs,
} from "../history-types.js";
import { hasUsage, mergeSummaryUsage, usageOnlySummary } from "../json-columns/usage-summary.js";
import { createCacheWarningApi } from "./cache-warning-store.js";
import type { ScanRunStatements } from "./scan-run-statements.js";
import { insertScanRun, INTERRUPTED_DETAIL_JSON } from "./scan-run-statements.js";
import { clearOpenedStream } from "./stream-state-store.js";

/** Collaborators one method body needs. */
export interface ScanRunsDeps {
  readonly lock: RunLock;
  readonly now: () => number;
  readonly insertScanRow: (input: OpenScanInput) => void;
  readonly requireScan: (scanId: string) => ScanRecord;
  readonly rebaseScanRow: (
    scanId: string,
    configHash: string,
    request: ScanRequestSnapshot,
  ) => void;
}

/** Statements and collaborators one method body needs. */
export interface ScanRunsCtx extends ScanRunsDeps {
  readonly db: DatabaseSync;
  readonly stmts: ScanRunStatements;
}

const fencedOpenScan = (ctx: ScanRunsCtx, input: OpenScanInput, owner?: string): number => {
  ctx.lock.assertOwner(owner, input.id);
  if (owner !== undefined && input.request === undefined) {
    throw new Error("history: fenced openScan requires a request snapshot");
  }
  ctx.insertScanRow(input);
  return insertScanRun({
    stmts: ctx.stmts,
    scanId: input.id,
    kind: "scan",
    startedAt: input.startedAt,
    doneAtStart: 0,
    inputFp: input.configHash,
  });
};

const fencedResumeScan = (ctx: ScanRunsCtx, scanId: string, o: ResumeScanOpts): number => {
  ctx.lock.assertOwner(o.owner, scanId);
  const scan = ctx.requireScan(scanId);
  if (scan.status === "running") {
    // The fenced caller holds this scan's lease, so an open run can
    // only belong to a writer that crashed or was killed — mark it
    // interrupted and continue the scan instead of refusing forever.
    ctx.stmts.closeInterrupted.run(ctx.now(), INTERRUPTED_DETAIL_JSON, scanId);
  }
  // Reopen clears the finished run's terminal summary; only validated
  // accumulated usage carries over. On a crash-residue 'running' row the
  // write is a no-op for status/finished_at and still normalizes any
  // stale summary a pre-fix reopen left behind.
  if (o.rebase !== undefined) {
    ctx.rebaseScanRow(scanId, o.rebase.configHash, o.rebase.request);
  }
  const retained = usageOnlySummary(scan.summary);
  ctx.stmts.reopenScan.run(retained === undefined ? null : JSON.stringify(retained), scanId);
  return insertScanRun({
    stmts: ctx.stmts,
    scanId,
    kind: "scan",
    startedAt: o.startedAt ?? ctx.now(),
    doneAtStart: scan.progressDone,
    inputFp: o.rebase?.configHash ?? scan.configHash,
  });
};

interface OpenStreamRunInput {
  readonly scanId: string;
  readonly streamKey: string;
  readonly detectorFp: string;
  readonly inputFp: string;
  readonly o: OpenStreamRunOpts;
}

const fencedOpenStreamRun = (ctx: ScanRunsCtx, input: OpenStreamRunInput): number => {
  ctx.lock.assertOwner(input.o.owner, input.scanId);
  clearOpenedStream(ctx, input);
  return insertScanRun({
    stmts: ctx.stmts,
    scanId: input.scanId,
    kind: "stream",
    startedAt: input.o.startedAt ?? ctx.now(),
    doneAtStart: input.o.doneAtStart ?? 0,
    streamKey: input.streamKey,
    detectorFp: input.detectorFp,
    inputFp: input.inputFp,
    detail: input.o.detail,
  });
};

const mergeRunUsage = (ctx: ScanRunsCtx, scanId: string, detail: unknown): void => {
  if (hasUsage(detail)) {
    const summary = mergeSummaryUsage(ctx.requireScan(scanId).summary, detail);
    ctx.stmts.setSummary.run(JSON.stringify(summary), scanId);
  }
};

/** Coverage marking is crash-safe by construction: the stream joins
 * scans.streams_json only inside the same transaction that closes its
 * run as completed — a crashed/stopped run never marks it. */
const markCompletedStream = (ctx: ScanRunsCtx, scanId: string, stream: DetectorId): void => {
  const row = ctx.stmts.streamsOfScan.get(scanId);
  const current = JSON.parse(String(row?.streams_json)) as string[];
  if (!current.includes(stream)) {
    ctx.stmts.setStreams.run(JSON.stringify([...current, stream]), scanId);
  }
};

interface OpenRunTarget {
  readonly scanId: string;
}

const requireOpenRun = (
  ctx: ScanRunsCtx,
  runId: number,
  owner: string | undefined,
): OpenRunTarget | undefined => {
  const run = ctx.stmts.runById.get(runId);
  if (run === undefined) {
    throw new Error(`history: unknown scan run ${String(runId)}`);
  }
  const scanId = String(run.scan_id);
  if (!ctx.lock.owns(owner, scanId)) {
    return undefined;
  }
  // One-shot: a second finish must not re-close the row, re-merge its
  // usage or re-mark the stream.
  if (String(run.status) !== "running") {
    throw new Error(`history: scan run ${String(runId)} is already finished`);
  }
  return { scanId };
};

const fencedFinishScanRun = (ctx: ScanRunsCtx, runId: number, o: FinishScanRunOpts): boolean => {
  const target = requireOpenRun(ctx, runId, o.owner);
  if (target === undefined) return false;
  ctx.stmts.closeRun.run(
    o.status,
    o.finishedAt ?? ctx.now(),
    o.doneAtEnd ?? null,
    o.detail === undefined ? "{}" : JSON.stringify(o.detail),
    runId,
  );
  mergeRunUsage(ctx, target.scanId, o.detail);
  if (o.markStream !== undefined && o.status === "completed") {
    markCompletedStream(ctx, target.scanId, o.markStream);
  }
  return true;
};

interface FinishScanInput {
  readonly scanId: string;
  readonly status: ScanFinishStatus;
  readonly summary: unknown;
  readonly finishedAt: number;
  readonly o: FinishScanOpts;
}

const fencedFinishScan = (ctx: ScanRunsCtx, input: FinishScanInput): boolean => {
  const { scanId, status, summary, finishedAt, o } = input;
  if (!ctx.lock.owns(o.owner, scanId)) {
    return false;
  }
  const scan = ctx.requireScan(scanId);
  // One-shot: a second finish must not double-merge usage or move the
  // terminal status/timestamp.
  if (scan.status !== "running") {
    throw new Error(`history: scan ${JSON.stringify(scanId)} is already finished`);
  }
  const mergedSummary = mergeSummaryUsage(scan.summary, summary);
  ctx.stmts.finishScanStmt.run(
    status,
    finishedAt,
    mergedSummary === undefined ? null : JSON.stringify(mergedSummary),
    scanId,
  );
  ctx.stmts.closeScanRun.run(
    status,
    finishedAt,
    scanId,
    o.runDetail === undefined ? "{}" : JSON.stringify(o.runDetail),
    scanId,
  );
  return true;
};

interface UpdateProgressInput {
  readonly scanId: string;
  readonly done: number;
  readonly total: number;
  readonly owner: string | undefined;
  readonly progressJson: string | null | undefined;
}

const fencedUpdateProgress = (ctx: ScanRunsCtx, input: UpdateProgressInput): boolean =>
  ctx.stmts.setProgress.run(
    input.done,
    input.total,
    input.progressJson ?? null,
    input.scanId,
    input.owner ?? null,
    input.owner ?? null,
    input.owner ?? null,
    input.scanId,
  ).changes > 0;

type LifecycleApi = Pick<
  HistoryStore,
  | "recordCachePermissionsWarning"
  | "openScan"
  | "resumeScan"
  | "openStreamRun"
  | "finishScanRun"
  | "finishScan"
  | "updateProgress"
>;

const openScanMethod =
  (ctx: ScanRunsCtx): HistoryStore["openScan"] =>
  (input, owner) =>
    inWriteTransaction(ctx.db, () => fencedOpenScan(ctx, input, owner));

const resumeScanMethod =
  (ctx: ScanRunsCtx): HistoryStore["resumeScan"] =>
  (scanId, o = {}) =>
    inWriteTransaction(ctx.db, () => fencedResumeScan(ctx, scanId, o));

const openStreamRunMethod =
  (ctx: ScanRunsCtx): HistoryStore["openStreamRun"] =>
  (...args: OpenStreamRunArgs) => {
    const [scanId, streamKey, detectorFp, inputFp, o = {}] = args;
    return inWriteTransaction(ctx.db, () =>
      fencedOpenStreamRun(ctx, { scanId, streamKey, detectorFp, inputFp, o }),
    );
  };

const finishScanRunMethod =
  (ctx: ScanRunsCtx): HistoryStore["finishScanRun"] =>
  (runId, o) =>
    inWriteTransaction(ctx.db, () => fencedFinishScanRun(ctx, runId, o));

const finishScanMethod =
  (ctx: ScanRunsCtx): HistoryStore["finishScan"] =>
  (...args: FinishScanArgs) => {
    const [scanId, status, summary, finishedAt, o = {}] = args;
    return inWriteTransaction(ctx.db, () =>
      fencedFinishScan(ctx, { scanId, status, summary, finishedAt, o }),
    );
  };

const updateProgressMethod =
  (ctx: ScanRunsCtx): HistoryStore["updateProgress"] =>
  (...args: UpdateProgressArgs) => {
    const [scanId, done, total, owner, progressJson] = args;
    return fencedUpdateProgress(ctx, { scanId, done, total, owner, progressJson });
  };

export const lifecycleApi = (ctx: ScanRunsCtx): LifecycleApi => ({
  ...createCacheWarningApi(ctx.db, ctx.lock),
  openScan: openScanMethod(ctx),
  resumeScan: resumeScanMethod(ctx),
  openStreamRun: openStreamRunMethod(ctx),
  finishScanRun: finishScanRunMethod(ctx),
  finishScan: finishScanMethod(ctx),
  updateProgress: updateProgressMethod(ctx),
});
