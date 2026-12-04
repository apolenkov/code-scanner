// Skipped-stream ledger writes (schema v10): one fenced UPDATE of
// scans.stream_state_json per call. Unlike progress_json the ledger
// survives reopenScan, so an ordinary resume keeps skipping those
// streams until a finish-skipped clears them.

import { inWriteTransaction } from "./run-lock.js";
import type { ScanRunsCtx } from "./scan-runs.impl.js";
import { encodeStreamState } from "./stream-state-json.js";

const fencedSetStreamSkipped = (
  ctx: ScanRunsCtx,
  scanId: string,
  skipped: readonly string[],
  owner?: string,
): void => {
  ctx.lock.assertOwner(owner, scanId);
  ctx.requireScan(scanId);
  ctx.stmts.setStreamState.run(encodeStreamState({ skipped }), scanId);
};

export const streamStateApi = (ctx: ScanRunsCtx) => ({
  setStreamSkipped: (
    scanId: string,
    skipped: readonly string[],
    owner?: string,
  ): void =>
    inWriteTransaction(ctx.db, () =>
      fencedSetStreamSkipped(ctx, scanId, skipped, owner),
    ),
});
