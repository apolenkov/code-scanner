// Method bodies of createFileWrites — each fenced write runs inside
// one BEGIN IMMEDIATE transaction with the ownership check (see
// file-writes.ts). The factory wires statements + deps into a
// FileWritesCtx and returns the api object built here.

import type { FileVerdict, GroupCompleted } from "@codescan/core";

import type { HistoryStore } from "../history-contract/history-store.js";
import type { MergeStreamSkippedArgs } from "../history-types/history-types.js";
import { inWriteTransaction } from "../row-codecs/run-lock.js";
import type { FileWritesCtx } from "./file-writes-context.js";
import { recordReadFile } from "./file-writes-read.js";
import { fencedRecordGroup } from "./file-writes-record.js";

const recordGroupMethod =
  (ctx: FileWritesCtx): HistoryStore["recordGroup"] =>
  (
    scanId: string,
    group: GroupCompleted,
    o: { readonly owner?: string; readonly runId?: number } = {},
  ): void => {
    inWriteTransaction(ctx.db, () => {
      fencedRecordGroup(ctx, {
        scanId,
        group,
        owner: o.owner,
        runId: o.runId,
      });
    });
  };

const recordReadVerdictsMethod =
  (ctx: FileWritesCtx): HistoryStore["recordReadVerdicts"] =>
  (scanId: string, files: readonly FileVerdict[], o: { readonly owner?: string } = {}): void => {
    inWriteTransaction(ctx.db, () => {
      ctx.lock.assertOwner(o.owner, scanId);
      // Ownership first, then existence — same fence order as
      // fencedRecordGroup, no existence leak to a fenced-out caller.
      const scan = ctx.requireScan(scanId);
      const nonPiStreams = scan.streams.filter((id) => id !== "pi");
      files.forEach((file) => {
        recordReadFile(ctx, { scanId, nonPiStreams, file });
      });
    });
  };

const mergeStreamSkippedMethod =
  (ctx: FileWritesCtx): HistoryStore["mergeStreamSkipped"] =>
  (...args: MergeStreamSkippedArgs): void => {
    const [scanId, detectorId, paths, owner] = args;
    inWriteTransaction(ctx.db, () => {
      ctx.lock.assertOwner(owner, scanId);
      // Existence is probed inside the write transaction, behind the
      // ownership check — same fence order as fencedRecordGroup, no
      // existence leak to a fenced-out caller. Run liveness is enforced
      // one layer up: the central-run session requires an open stream
      // run before delegating here, and this signature carries no runId.
      ctx.requireScan(scanId);
      paths.forEach((path) => {
        ctx.stmts.markSkipped.run(detectorId, scanId, path);
      });
    });
  };

/** The public object createFileWrites returns. */
export const fileWritesApi = (
  ctx: FileWritesCtx,
): Pick<HistoryStore, "recordGroup" | "recordReadVerdicts" | "mergeStreamSkipped"> => ({
  recordGroup: recordGroupMethod(ctx),
  recordReadVerdicts: recordReadVerdictsMethod(ctx),
  mergeStreamSkipped: mergeStreamSkippedMethod(ctx),
});
