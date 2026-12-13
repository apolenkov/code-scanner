// Method bodies of createFileWrites — each fenced write runs inside
// one BEGIN IMMEDIATE transaction with the ownership check (see
// file-writes.ts). The factory wires statements + deps into a
// FileWritesCtx and returns the api object built here.

import type { DatabaseSync } from "node:sqlite";

import {
  type DetectorId,
  type FileVerdict,
  type GroupCompleted,
  reportedStatus,
} from "@codescan/core";

import type { FileWriteStatements } from "./file-write-statements.js";
import { insertFindings, supersedeCheckedStreams } from "./finding-writes.js";
import { fileFromRow, fileVerdictParts } from "./history-rows.js";
import type {
  GroupStreamStatus,
  HistoryFileRow,
  ScanRecord,
} from "./history-store.js";
import { piFieldsForGroup, piStreamStatusOf } from "./pi-file-state.js";
import { persistResumeKeys } from "./resume-key-writes.js";
import type { RunLock } from "./run-lock.js";
import { inWriteTransaction } from "./run-lock.js";

/** Statements and collaborators one method body needs. */
interface FileWritesCtx {
  readonly db: DatabaseSync;
  readonly stmts: FileWriteStatements;
  readonly lock: RunLock;
  readonly requireScan: (scanId: string) => ScanRecord;
}

/** Prior stream outcomes merge only within the same content version;
 * changed bytes start with no prior coverage. Read-phase writes omit
 * groupSha256 because they preserve the known version. */
const fileState = (
  ctx: FileWritesCtx,
  scanId: string,
  path: string,
  groupSha256?: string,
): {
  prior: HistoryFileRow | undefined;
  streams: Map<DetectorId, GroupStreamStatus>;
} => {
  const row = ctx.stmts.fileByPath.get(scanId, path);
  const prior = row === undefined ? undefined : fileFromRow(row);
  const priorStreams =
    prior === undefined ||
    (groupSha256 !== undefined && prior.sha256 !== groupSha256)
      ? []
      : prior.streams;
  return { prior, streams: new Map(priorStreams) };
};

/** "Findings already cover this path under the version being written".
 * A flagged row proves nothing by itself once files.sha256 is
 * latest-wins — the probe must be against the sha the row is about to
 * carry: group.sha256 for a group emission, the kept prior sha for a
 * read-phase row (the file was not read, its version did not move). */
const storedFlagged = (
  ctx: FileWritesCtx,
  scanId: string,
  path: string,
  sha256: string,
): boolean => ctx.stmts.pathFlagged.get(scanId, path, sha256)?.has === 1;

const assertActiveRun = (
  ctx: FileWritesCtx,
  scanId: string,
  owner: string | undefined,
  runId: number | undefined,
): void => {
  if (owner !== undefined && runId === undefined) {
    throw new Error("history: fenced recordGroup requires runId");
  }
  if (runId === undefined) return;
  const run = ctx.stmts.activeRunById.get(runId);
  if (
    run === undefined ||
    String(run.scan_id) !== scanId ||
    String(run.status) !== "running"
  ) {
    throw new Error(
      "history: recordGroup runId must be an active run of this scan",
    );
  }
};

/** What one group emission did to the findings table. */
interface Emission {
  readonly findingPaths: ReadonlySet<string>;
  readonly superseded: ReadonlySet<string>;
}

const priorKeepsFlag = (
  ctx: FileWritesCtx,
  scanId: string,
  group: GroupCompleted,
  path: string,
  prior: HistoryFileRow | undefined,
  supersededHere: boolean,
): boolean =>
  prior?.verdict === "flagged" &&
  prior.sha256 === group.sha256 &&
  (!supersededHere || storedFlagged(ctx, scanId, path, group.sha256));

const clearedErrorStaysFlagged = (
  ctx: FileWritesCtx,
  scanId: string,
  group: GroupCompleted,
  path: string,
  prior: HistoryFileRow | undefined,
): boolean =>
  prior?.verdict === "error" &&
  group.scan.errorCode === undefined &&
  ![...group.scan.perStream.values()].includes("error") &&
  storedFlagged(ctx, scanId, path, group.sha256);

const groupFlagged = (
  ctx: FileWritesCtx,
  scanId: string,
  group: GroupCompleted,
  emission: Emission,
  path: string,
  prior: HistoryFileRow | undefined,
): boolean =>
  emission.findingPaths.has(path) ||
  priorKeepsFlag(
    ctx,
    scanId,
    group,
    path,
    prior,
    emission.superseded.has(path),
  ) ||
  clearedErrorStaysFlagged(ctx, scanId, group, path, prior);

/** Merge one group's stream results with prior rows for the same bytes. */
const recordFile = (
  ctx: FileWritesCtx,
  scan: ScanRecord,
  group: GroupCompleted,
  emission: Emission,
  path: string,
): void => {
  const { prior, streams } = fileState(ctx, scan.id, path, group.sha256);
  for (const [id, status] of group.scan.perStream) {
    streams.set(id, reportedStatus(group.scan.group, status));
  }
  const piStatus = piStreamStatusOf(group);
  if (piStatus !== undefined) {
    streams.set("pi", reportedStatus(group.scan.group, piStatus));
  }
  const flagged = groupFlagged(ctx, scan.id, group, emission, path, prior);
  const pi = piFieldsForGroup(group, prior);
  const { verdict, skipReason, errorCode } = fileVerdictParts(
    group.scan.errorCode,
    group.scan.group.skippedReason,
    streams,
    // Only a cleared prior error needs a version-scoped probe; common
    // clean, skipped, and already-flagged paths answer from row state.
    flagged,
    prior?.errorCode,
    pi.status,
  );
  ctx.stmts.upsertFile.run(
    scan.id,
    path,
    group.sha256,
    verdict,
    skipReason ?? null,
    errorCode ?? null,
    JSON.stringify(Object.fromEntries(streams)),
    pi.status ?? null,
    pi.reason ?? null,
    pi.selection ?? null,
  );
};

const fencedRecordGroup = (
  ctx: FileWritesCtx,
  scanId: string,
  group: GroupCompleted,
  o: { readonly owner?: string; readonly runId?: number },
): void => {
  ctx.lock.assertOwner(o.owner, scanId);
  // Existence is probed inside the write transaction, behind the
  // ownership check — a fenced-out caller learns only ownership loss,
  // never whether the scan id exists.
  const scan = ctx.requireScan(scanId);
  const reveal = scan.reveal;
  assertActiveRun(ctx, scanId, o.owner, o.runId);
  const superseded = supersedeCheckedStreams(ctx, scanId, group);
  insertFindings(ctx, scanId, group, reveal, o.runId);
  // "This emission flags this path": the re-attributed paths are
  // exactly what paths_json just stored — one set per group lets
  // every row decide coverage without re-reading the findings
  // table. See fileVerdictParts for the verdict precedence.
  const findingPaths = new Set(group.scan.findings.flatMap((f) => f.paths));
  for (const path of group.paths) {
    recordFile(ctx, scan, group, { findingPaths, superseded }, path);
  }
  persistResumeKeys(ctx.stmts, scanId, group, o.runId);
};

/** One read-phase row: the verdict comes from the read result itself,
 * not from a group emission. The file never reached detection.
 * Stored findings under the row's kept sha still win; an error verdict
 * keeps its typed code; the sha256 the row already had is preserved
 * (the file was not read this run). */
const recordReadFile = (
  ctx: FileWritesCtx,
  scanId: string,
  nonPiStreams: readonly DetectorId[],
  file: FileVerdict,
): void => {
  const { prior, streams } = fileState(ctx, scanId, file.path);
  // The verdict's Pi state, else the stored one as a whole: a run without
  // Pi (a stream added later) re-reads the path and must not erase the
  // state a Pi run stamped (spec dashboard-history-coverage).
  const pi: Pick<FileVerdict, "piStatus" | "piReason" | "piSelectionReason"> =
    (file.piStatus === undefined ? prior : file) ?? {};
  for (const id of nonPiStreams) streams.set(id, "skipped");
  // Only the current run can declare a Pi exclusion. The scan may already
  // list Pi from an earlier run, or a new Pi run may still be open.
  if (file.piReason === "file-excluded") streams.set("pi", "skipped");
  const sha256 = prior?.sha256 ?? "";
  const flagged =
    file.verdict === "flagged" ||
    prior?.verdict === "flagged" ||
    (prior?.verdict === "error" &&
      storedFlagged(ctx, scanId, file.path, sha256));
  const { verdict, skipReason, errorCode } = fileVerdictParts(
    file.verdict === "error" ? file.code : undefined,
    file.verdict === "skipped" ? file.reason : undefined,
    streams,
    flagged,
    prior?.errorCode,
    pi.piStatus,
  );
  ctx.stmts.upsertFile.run(
    scanId,
    file.path,
    sha256,
    verdict,
    skipReason ?? null,
    errorCode ?? null,
    JSON.stringify(Object.fromEntries(streams)),
    pi.piStatus ?? null,
    pi.piReason ?? null,
    pi.piSelectionReason ?? null,
  );
};

/** The public object createFileWrites returns. */
export const fileWritesApi = (ctx: FileWritesCtx) => ({
  recordGroup: (
    scanId: string,
    group: GroupCompleted,
    o: { readonly owner?: string; readonly runId?: number } = {},
  ): void => {
    inWriteTransaction(ctx.db, () => fencedRecordGroup(ctx, scanId, group, o));
  },
  recordReadVerdicts: (
    scanId: string,
    files: readonly FileVerdict[],
    o: { readonly owner?: string } = {},
  ): void => {
    inWriteTransaction(ctx.db, () => {
      ctx.lock.assertOwner(o.owner, scanId);
      // Ownership first, then existence — same fence order as
      // fencedRecordGroup, no existence leak to a fenced-out caller.
      const scan = ctx.requireScan(scanId);
      const nonPiStreams = scan.streams.filter((id) => id !== "pi");
      for (const file of files) {
        recordReadFile(ctx, scanId, nonPiStreams, file);
      }
    });
  },
  mergeStreamSkipped: (
    scanId: string,
    detectorId: DetectorId,
    paths: readonly string[],
    owner?: string,
  ): void => {
    inWriteTransaction(ctx.db, () => {
      ctx.lock.assertOwner(owner, scanId);
      // Existence is probed inside the write transaction, behind the
      // ownership check — same fence order as fencedRecordGroup, no
      // existence leak to a fenced-out caller. Run liveness is enforced
      // one layer up: the central-run session requires an open stream
      // run before delegating here, and this signature carries no runId.
      ctx.requireScan(scanId);
      for (const path of paths) {
        ctx.stmts.markSkipped.run(detectorId, scanId, path);
      }
    });
  },
});
