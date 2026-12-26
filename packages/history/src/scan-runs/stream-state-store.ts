// Skipped-stream ledger writes: one fenced UPDATE of
// scans.stream_state_json per call. Unlike progress_json the ledger
// survives reopenScan, so an ordinary resume keeps skipping those
// streams until a finish-skipped clears them.

import { inWriteTransaction } from "../database/run-lock.js";
import type { HistoryStore } from "../history-store.js";
import { encodeStreamState } from "../json-columns/stream-state-json.js";
import type { ScanRunsCtx } from "./scan-runs.impl.js";

interface SetStreamSkippedInput {
  readonly scanId: string;
  readonly skipped: readonly string[];
  readonly owner: string | undefined;
}

const fencedSetStreamSkipped = (ctx: ScanRunsCtx, input: SetStreamSkippedInput): void => {
  ctx.lock.assertOwner(input.owner, input.scanId);
  ctx.requireScan(input.scanId);
  ctx.stmts.setStreamState.run(encodeStreamState({ skipped: input.skipped }), input.scanId);
};

export const streamStateApi = (ctx: ScanRunsCtx): Pick<HistoryStore, "setStreamSkipped"> => ({
  setStreamSkipped: (scanId: string, skipped: readonly string[], owner?: string): void => {
    inWriteTransaction(ctx.db, () => {
      fencedSetStreamSkipped(ctx, { scanId, skipped, owner });
    });
  },
});

/** Called inside the transaction inserting the run, after ownership validation. */
export const clearOpenedStream = (
  ctx: ScanRunsCtx,
  input: { readonly scanId: string; readonly streamKey: string },
): void => {
  const skipped = ctx.requireScan(input.scanId).streamState?.skipped ?? [];
  const stream = input.streamKey.startsWith("oss:") ? "oss" : input.streamKey;
  if (skipped.includes(stream)) {
    const state = encodeStreamState({ skipped: skipped.filter((id) => id !== stream) });
    ctx.stmts.setStreamState.run(state, input.scanId);
  }
};
