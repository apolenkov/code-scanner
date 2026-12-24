// @codescan/history — central scan-history store (spec dashboard-history).
// openHistory(dbPath) is the only entry point; defaultHistoryPath() is the
// conventional location shared by the CLI and the dashboard.

export { HISTORY_SCHEMA_VERSION } from "./database/history-schema.js";
export { rollbackQuietly } from "./database/rollback-quietly.js";
export { DEFAULT_LOCK_STALE_MS } from "./database/run-lock.js";
export type * from "./history-store.js";
export { HistoryOwnershipError } from "./history-store.js";
export { GROUP_STREAM_STATUSES, HISTORY_SCAN_STATUSES, SCAN_RUN_KINDS } from "./history-store.js";
export { decodeScanRequest } from "./json-columns/request-decode.js";
export type { ScanProgressRecord, ScanStreamCoverage } from "./json-columns/scan-progress-json.js";
export { decodeScanProgress, encodeScanProgress } from "./json-columns/scan-progress-json.js";
export { requestJsonOf } from "./json-columns/scan-request-json.js";
export type { StreamState } from "./json-columns/stream-state-json.js";
export { decodeStreamState, encodeStreamState } from "./json-columns/stream-state-json.js";
export type { DecodedScanSummary } from "./json-columns/summary-decode.js";
export { decodeScanSummary } from "./json-columns/summary-decode.js";
export type { OpenHistoryOptions } from "./open-history/open-history.js";
export { defaultHistoryPath, openHistory } from "./open-history/open-history.js";
export type { QueuedScanRequest } from "./scan-queue/queued-scan-request.js";
export type {
  QueuedScanRecord,
  QueueFailureCode,
  ScanQueueStore,
} from "./scan-queue/queued-scan-store.js";
export { ScanQueueError } from "./scan-queue/queued-scan-store.js";
