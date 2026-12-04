// Method bodies of createScanRuns — each fenced write runs inside the
// same BEGIN IMMEDIATE transaction as its ownership check (see
// scan-runs.ts). The factory wires statements + deps into a ScanRunsCtx
// and returns the api object built here.

import type { DatabaseSync } from "node:sqlite";

import type { DetectorId } from "@codescan/core";

import { createCacheWarningApi } from "./cache-warning-store.js";
import type {
  OpenScanInput,
  ScanFinishStatus,
  ScanRecord,
  ScanRequestSnapshot,
} from "./history-store.js";
import type { RunLock } from "./run-lock.js";
import { inWriteTransaction } from "./run-lock.js";
import type {
  FinishScanOpts,
  FinishScanRunOpts,
  OpenStreamRunOpts,
  ResumeScanOpts,
  ScanRunStatements,
} from "./scan-run-statements.js";
import {
  insertScanRun,
  INTERRUPTED_DETAIL_JSON,
} from "./scan-run-statements.js";
import {
  hasUsage,
  mergeSummaryUsage,
  usageOnlySummary,
} from "./usage-summary.js";

/** Statements and collaborators one method body needs. */
export interface ScanRunsCtx {
  readonly db: DatabaseSync;
  readonly stmts: ScanRunStatements;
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

const fencedOpenScan = (
  ctx: ScanRunsCtx,
  input: OpenScanInput,
  owner?: string,
): number => {
  ctx.lock.assertOwner(owner, input.id);
  if (owner !== undefined && input.request === undefined) {
    throw new Error("history: fenced openScan requires a request snapshot");
  }
  ctx.insertScanRow(input);
  return insertScanRun(ctx.stmts, input.id, "scan", input.startedAt, 0, {
    inputFp: input.configHash,
  });
};

const fencedResumeScan = (
  ctx: ScanRunsCtx,
  scanId: string,
  o: ResumeScanOpts,
): number => {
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
  ctx.stmts.reopenScan.run(
    retained === undefined ? null : JSON.stringify(retained),
    scanId,
  );
  return insertScanRun(
    ctx.stmts,
    scanId,
    "scan",
    o.startedAt ?? ctx.now(),
    scan.progressDone,
    {
      inputFp: o.rebase?.configHash ?? scan.configHash,
    },
  );
};

const fencedOpenStreamRun = (
  ctx: ScanRunsCtx,
  scanId: string,
  streamKey: string,
  detectorFp: string,
  inputFp: string,
  o: OpenStreamRunOpts,
): number => {
  ctx.lock.assertOwner(o.owner, scanId);
  ctx.requireScan(scanId);
  return insertScanRun(
    ctx.stmts,
    scanId,
    "stream",
    o.startedAt ?? ctx.now(),
    o.doneAtStart ?? 0,
    {
      streamKey,
      detectorFp,
      inputFp,
      detail: o.detail,
    },
  );
};

const mergeRunUsage = (
  ctx: ScanRunsCtx,
  scanId: string,
  detail: unknown,
): void => {
  if (hasUsage(detail)) {
    const summary = mergeSummaryUsage(ctx.requireScan(scanId).summary, detail);
    ctx.stmts.setSummary.run(JSON.stringify(summary), scanId);
  }
};

/** Coverage marking is crash-safe by construction: the stream joins
 * scans.streams_json only inside the same transaction that closes its
 * run as completed — a crashed/stopped run never marks it. */
const markCompletedStream = (
  ctx: ScanRunsCtx,
  scanId: string,
  stream: DetectorId,
): void => {
  const row = ctx.stmts.streamsOfScan.get(scanId);
  const current = JSON.parse(String(row?.streams_json)) as string[];
  if (!current.includes(stream)) {
    ctx.stmts.setStreams.run(JSON.stringify([...current, stream]), scanId);
  }
};

const fencedFinishScanRun = (
  ctx: ScanRunsCtx,
  runId: number,
  o: FinishScanRunOpts,
): boolean => {
  const run = ctx.stmts.runById.get(runId);
  if (run === undefined) {
    throw new Error(`history: unknown scan run ${runId}`);
  }
  if (!ctx.lock.owns(o.owner, String(run.scan_id))) {
    return false;
  }
  // One-shot: a second finish must not re-close the row, re-merge its
  // usage or re-mark the stream.
  if (String(run.status) !== "running") {
    throw new Error(`history: scan run ${runId} is already finished`);
  }
  ctx.stmts.closeRun.run(
    o.status,
    o.finishedAt ?? ctx.now(),
    o.doneAtEnd ?? null,
    o.detail === undefined ? "{}" : JSON.stringify(o.detail),
    runId,
  );
  const scanId = String(run.scan_id);
  mergeRunUsage(ctx, scanId, o.detail);
  if (o.markStream !== undefined && o.status === "completed") {
    markCompletedStream(ctx, scanId, o.markStream);
  }
  return true;
};

const fencedFinishScan = (
  ctx: ScanRunsCtx,
  scanId: string,
  status: ScanFinishStatus,
  summary: unknown,
  finishedAt: number,
  o: FinishScanOpts,
): boolean => {
  if (!ctx.lock.owns(o.owner, scanId)) {
    return false;
  }
  const scan = ctx.requireScan(scanId);
  // One-shot: a second finish must not double-merge usage or move the
  // terminal status/timestamp.
  if (scan.status !== "running") {
    throw new Error(
      `history: scan ${JSON.stringify(scanId)} is already finished`,
    );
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

const fencedUpdateProgress = (
  ctx: ScanRunsCtx,
  scanId: string,
  done: number,
  total: number,
  owner?: string,
  progressJson?: string | null,
): boolean =>
  ctx.stmts.setProgress.run(
    done,
    total,
    progressJson ?? null,
    scanId,
    owner ?? null,
    owner ?? null,
    owner ?? null,
    scanId,
  ).changes > 0;

export const lifecycleApi = (ctx: ScanRunsCtx) => ({
  ...createCacheWarningApi(ctx.db, ctx.lock),
  openScan: (input: OpenScanInput, owner?: string): number =>
    inWriteTransaction(ctx.db, () => fencedOpenScan(ctx, input, owner)),
  resumeScan: (scanId: string, o: ResumeScanOpts = {}): number =>
    inWriteTransaction(ctx.db, () => fencedResumeScan(ctx, scanId, o)),
  openStreamRun: (
    scanId: string,
    streamKey: string,
    detectorFp: string,
    inputFp: string,
    o: OpenStreamRunOpts = {},
  ): number =>
    inWriteTransaction(ctx.db, () =>
      fencedOpenStreamRun(ctx, scanId, streamKey, detectorFp, inputFp, o),
    ),
  finishScanRun: (runId: number, o: FinishScanRunOpts): boolean =>
    inWriteTransaction(ctx.db, () => fencedFinishScanRun(ctx, runId, o)),
  finishScan: (
    scanId: string,
    status: ScanFinishStatus,
    summary: unknown,
    finishedAt: number,
    o: FinishScanOpts = {},
  ): boolean =>
    inWriteTransaction(ctx.db, () =>
      fencedFinishScan(ctx, scanId, status, summary, finishedAt, o),
    ),
  updateProgress: (
    scanId: string,
    done: number,
    total: number,
    owner?: string,
    progressJson?: string | null,
  ): boolean =>
    fencedUpdateProgress(ctx, scanId, done, total, owner, progressJson),
});
