// Scan lifecycle + scan_runs bookkeeping (spec dashboard-history C3/C4).
// Every mutating method here is owner-fenced: the check runs inside the
// same BEGIN IMMEDIATE transaction as the writes, so a lock stolen
// between calls can never split the guard from the guarded write.
// Hard writes throw HistoryOwnershipError; soft writes (updateProgress,
// finish*) return false and persist nothing.
// Statements live in scan-run-statements.ts, the method bodies in
// scan-runs.impl.ts — this factory only wires them together.

import type { DatabaseSync } from "node:sqlite";

import type {
  OpenScanInput,
  ScanRecord,
  ScanRequestSnapshot,
} from "./history-store.js";
import type { RunLock } from "./run-lock.js";
import { prepareScanRunStatements } from "./scan-run-statements.js";
import { lifecycleApi } from "./scan-runs.impl.js";
import { scanRunsQueryApi } from "./scan-runs.queries.js";
import { streamStateApi } from "./stream-state-store.js";

interface ScanRunsDeps {
  readonly lock: RunLock;
  readonly now: () => number;
  /** Writes the scans header row; owned by the composition root which
   * holds the scans INSERT statement. */
  readonly insertScanRow: (input: OpenScanInput) => void;
  readonly requireScan: (scanId: string) => ScanRecord;
  readonly rebaseScanRow: (
    scanId: string,
    configHash: string,
    request: ScanRequestSnapshot,
  ) => void;
}

export const createScanRuns = (db: DatabaseSync, deps: ScanRunsDeps) => {
  const ctx = {
    db,
    stmts: prepareScanRunStatements(db),
    lock: deps.lock,
    now: deps.now,
    insertScanRow: deps.insertScanRow,
    requireScan: deps.requireScan,
    rebaseScanRow: deps.rebaseScanRow,
  };
  return {
    ...lifecycleApi(ctx),
    ...streamStateApi(ctx),
    ...scanRunsQueryApi(ctx),
  };
};
