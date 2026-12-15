// @codescan/history — central scan-history store (spec dashboard-history).
// openHistory(dbPath) is the only entry point; defaultHistoryPath() is the
// conventional location shared by the CLI and the dashboard.

export { HISTORY_SCHEMA_VERSION } from "./history-contract/history-schema.js";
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
} from "./history-contract/history-store.js";
export { HistoryOwnershipError } from "./history-contract/history-store.js";
export {
  GROUP_STREAM_STATUSES,
  HISTORY_SCAN_STATUSES,
  SCAN_RUN_KINDS,
} from "./history-contract/history-store.js";
export type { OpenHistoryOptions } from "./open-history/open-history.js";
export { defaultHistoryPath, openHistory } from "./open-history/open-history.js";
export type { QueuedScanRequest } from "./pi-added/queued-scan-request.js";
export type {
  QueuedScanRecord,
  QueueFailureCode,
  ScanQueueStore,
} from "./pi-added/queued-scan-store.js";
export { ScanQueueError } from "./pi-added/queued-scan-store.js";
export { decodeScanRequest } from "./pi-added/request-decode.js";
export { rollbackQuietly } from "./pi-added/rollback-quietly.js";
export { DEFAULT_LOCK_STALE_MS } from "./row-codecs/run-lock.js";
export type { ScanProgressRecord, ScanStreamCoverage } from "./row-codecs/scan-progress-json.js";
export { decodeScanProgress, encodeScanProgress } from "./row-codecs/scan-progress-json.js";
export { requestJsonOf } from "./row-codecs/scan-request-json.js";
export type { StreamState } from "./stream-state/stream-state-json.js";
export { decodeStreamState, encodeStreamState } from "./stream-state/stream-state-json.js";
export type { DecodedScanSummary } from "./stream-state/summary-decode.js";
export { decodeScanSummary } from "./stream-state/summary-decode.js";
