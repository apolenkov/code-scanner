// @codescan/history — central scan-history store (spec dashboard-history).
// openHistory(dbPath) is the only entry point; defaultHistoryPath() is the
// conventional location shared by the CLI and the dashboard.

export { HISTORY_SCHEMA_VERSION } from "./history-schema.js";
export type {
  ConsolidatedFileRow,
  GroupStreamStatus,
  HistoryFileRow,
  HistoryScanStatus,
  HistoryStore,
  JudgmentRecord,
  ListScansQuery,
  OpenScanInput,
  RunFingerprint,
  RunLockPulse,
  RunLockSnapshot,
  ScanFinishStatus,
  ScanManifestEntry,
  ScanManifestHash,
  ScanManifestPath,
  ScanRecord,
  ScanRequestSnapshot,
  ScanRunKind,
  ScanRunRecord,
  StoredResultFingerprint,
} from "./history-store.js";
export { HistoryOwnershipError } from "./history-store.js";
export {
  GROUP_STREAM_STATUSES,
  HISTORY_SCAN_STATUSES,
  SCAN_RUN_KINDS,
} from "./history-store.js";
export type { OpenHistoryOptions } from "./open-history.js";
export { defaultHistoryPath, openHistory } from "./open-history.js";
export type { QueuedScanRequest } from "./queued-scan-request.js";
export type {
  QueuedScanRecord,
  QueueFailureCode,
  ScanQueueStore,
} from "./queued-scan-store.js";
export { ScanQueueError } from "./queued-scan-store.js";
export { decodeScanRequest } from "./request-decode.js";
export { rollbackQuietly } from "./rollback-quietly.js";
export { DEFAULT_LOCK_STALE_MS } from "./run-lock.js";
export type {
  ScanProgressRecord,
  ScanStreamCoverage,
} from "./scan-progress-json.js";
export {
  decodeScanProgress,
  encodeScanProgress,
} from "./scan-progress-json.js";
export { requestJsonOf } from "./scan-request-json.js";
export type { StreamState } from "./stream-state-json.js";
export { decodeStreamState, encodeStreamState } from "./stream-state-json.js";
export type { DecodedScanSummary } from "./summary-decode.js";
export { decodeScanSummary } from "./summary-decode.js";
