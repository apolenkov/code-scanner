// Skipped-stream ledger writes: one fenced UPDATE of
// scans.stream_state_json per call. Unlike progress_json the ledger
// survives reopenScan, so an ordinary resume keeps skipping those
// streams until a finish-skipped clears them.

import type { HistoryStore } from "../history-contract/history-store.js";
import { inWriteTransaction } from "../row-codecs/run-lock.js";
import type { ScanRunsCtx } from "../row-codecs/scan-runs.impl.js";
import { encodeStreamState } from "./stream-state-json.js";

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
