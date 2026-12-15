// Scan lifecycle + scan_runs bookkeeping (spec dashboard-history).
// Every mutating method here is owner-fenced: the check runs inside the
// same BEGIN IMMEDIATE transaction as the writes, so a lock stolen
// between calls can never split the guard from the guarded write.
// Hard writes throw HistoryOwnershipError; soft writes (updateProgress,
// finish*) return false and persist nothing.
// Statements live in scan-run-statements.ts, the method bodies in
// scan-runs.impl.ts — this factory only wires them together.

import type { DatabaseSync } from "node:sqlite";

import type {
  HistoryStore,
  OpenScanInput,
  ScanRecord,
  ScanRequestSnapshot,
} from "../history-contract/history-store.js";
import { streamStateApi } from "../stream-state/stream-state-store.js";
import type { RunLock } from "./run-lock.js";
import { prepareScanRunStatements } from "./scan-run-statements.js";
import { lifecycleApi } from "./scan-runs.impl.js";
import { scanRunsQueryApi } from "./scan-runs.queries.js";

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

type ScanRunsApi = Pick<
  HistoryStore,
  | "recordCachePermissionsWarning"
  | "openScan"
  | "resumeScan"
  | "openStreamRun"
  | "finishScanRun"
  | "finishScan"
  | "updateProgress"
  | "setStreamSkipped"
  | "scanRuns"
  | "completedKeysForStream"
  | "storedResultsForStream"
>;

export const createScanRuns = (db: DatabaseSync, deps: ScanRunsDeps): ScanRunsApi => {
  const ctx = { db, stmts: prepareScanRunStatements(db), ...deps };
  return {
    ...lifecycleApi(ctx),
    ...streamStateApi(ctx),
    ...scanRunsQueryApi(ctx),
  };
};
