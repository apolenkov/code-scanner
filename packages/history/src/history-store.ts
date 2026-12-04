// Scan-history persistence contract (spec dashboard-history). Today the
// CLI opens one SQLite store per report dir (`findings.db`); the spec's
// end-state is a central ~/.code-scanner/history.db shared with the
// dashboard (T13). Writes are incremental — one transaction per completed
// group — so a stopped or killed run resumes where it left off, and the
// live dashboard sees progress without a finished scan.
//
// SECURITY CONTRACT: plaintext never enters history. Findings arrive with
// excerpts already masked by the pipeline, and for a `reveal` scan
// recordGroup degrades the stored excerpt to "…" — the row keeps only
// finding metadata, mirroring the cache.adapter contract.
//
// OWNERSHIP (spec dashboard-history C3): one run_lock row owns the
// database's active run. Mutating methods accept an optional owner token;
// a store opened for a fenced run passes it to every write, and the write
// is conditioned on the token and scan id still matching run_lock — a
// stolen lock turns later writes into HistoryOwnershipError (hard writes)
// or `false` (soft writes). `undefined` owner is allowed only when no run
// is active, preserving the per-report database writer.
//
// The row/enum vocabulary the contract speaks lives in history-types.ts
// and is re-exported here so this module stays the single import surface.

import type {
  DetectorId,
  FileVerdict,
  Finding,
  GroupCompleted,
  StoredDetectorResult,
} from "@codescan/core";

import type {
  ConsolidatedFileRow,
  HistoryFileRow,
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
  ScanRunRecord,
  StoredResultFingerprint,
} from "./history-types.js";
import type { ScanQueueStore } from "./queued-scan-store.js";

export type {
  ConsolidatedFileRow,
  GroupStreamStatus,
  HistoryFileRow,
  HistoryScanStatus,
  JudgmentRecord,
  ListScansQuery,
  OpenScanInput,
  PiGateRequestIdentity,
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
} from "./history-types.js";
export {
  GROUP_STREAM_STATUSES,
  HISTORY_SCAN_STATUSES,
  HistoryOwnershipError,
  SCAN_RUN_KINDS,
} from "./history-types.js";

/** Central scan-history store. All methods are synchronous —
 * node:sqlite is synchronous and every write is already a bounded
 * transaction (backupTo aside, which wraps the async backup API). */
export interface HistoryStore {
  readonly scanQueue: ScanQueueStore;
  readonly recordCachePermissionsWarning: (
    scanId: string,
    owner: string,
  ) => boolean;
  /** Atomically acquires the singleton run lock: succeeds when no row
   * exists, the row's heartbeat is older than staleMs, or the same owner
   * already holds it (re-acquire refreshes). Returns the owner token on
   * success, `undefined` while a foreign live owner holds the lock. */
  readonly acquireRun: (
    scanId: string,
    owner: string,
    staleMs: number,
  ) => string | undefined;
  /** Heartbeat: refreshes run_lock while the token owns it and reports
   * whether a stop was requested against the lock. `owned: false` means
   * the lock was lost — the writer must abort without finish writes. */
  readonly pulseRun: (token: string) => RunLockPulse;
  /** Releases the lock — only for the token that owns it. */
  readonly releaseRun: (token: string) => void;
  /** Flags stop_requested on a LIVE lock held for this scan — works
   * against a foreign owner's run (dashboard stop). False on a missing
   * or stale lock. */
  readonly requestStop: (scanId: string, staleMs?: number) => boolean;
  /** Observes the lock state for a scan without exposing the token. */
  readonly lockState: (
    scanId: string,
    staleMs?: number,
  ) => RunLockSnapshot | undefined;
  /** Observes the live singleton lease even before its scan row exists. */
  readonly currentRun: (
    staleMs?: number,
  ) => { readonly scanId: string } | undefined;

  /** Fenced: opens a scan row in `running` status plus its first
   * kind='scan' scan_runs row (input_fp copies config_hash) in one
   * transaction. Returns the scan_runs runId. Throws on a duplicate id
   * and HistoryOwnershipError on a lost/mismatched owner. */
  readonly openScan: (input: OpenScanInput, owner?: string) => number;
  /** Fenced resume of a finished/stopped scan: flips status back to
   * running, clears finished_at, and replaces summary_json with the
   * validated accumulated usage only — the finished run's terminal
   * counters must not resurface while the resumed run is live. Opens a
   * new kind='scan' run with done_at_start = stored progress_done.
   * Touches config_hash/request_json only for an explicit `rebase`
   * (versioned pass after an incompatible resume; the new run's input_fp
   * is the new hash and older runs/keys/rows stay as written). A scan still marked running
   * is crash residue once the caller holds its lease — the lock outlives
   * a run — so resumeScan closes every open run as failed (detail
   * `interrupted: "owner-lease-stale"`) and continues the scan.
   * Throws HistoryOwnershipError on a lost/mismatched owner. */
  readonly resumeScan: (
    scanId: string,
    o?: {
      readonly startedAt?: number;
      readonly owner?: string;
      readonly rebase?: {
        readonly configHash: string;
        readonly request: ScanRequestSnapshot;
      };
    },
  ) => number;
  /** Fenced: opens a kind='stream' run for an add-stream job, carrying
   * the detector fingerprint and input fingerprint the retry must match.
   * Returns the runId. */
  readonly openStreamRun: (
    scanId: string,
    streamKey: string,
    detectorFp: string,
    inputFp: string,
    o?: {
      readonly owner?: string;
      readonly startedAt?: number;
      readonly doneAtStart?: number;
      readonly detail?: unknown;
    },
  ) => number;
  /** Fenced soft write: closes a scan_runs row. `markStream` applies ONLY
   * on status 'completed' — unions the stream into scans.streams_json in
   * the same transaction; any other status leaves coverage untouched.
   * `detail` is json_patch-merged into detail_json (non-secret fields
   * only). One-shot: throws on an already-finished run — a repeated close
   * must not re-merge usage or re-mark coverage. Returns false on lost
   * ownership. */
  readonly finishScanRun: (
    runId: number,
    o: {
      readonly status: ScanFinishStatus;
      readonly finishedAt?: number;
      readonly doneAtEnd?: number;
      readonly owner?: string;
      readonly detail?: unknown;
      readonly markStream?: DetectorId;
    },
  ) => boolean;
  /** All runs of a scan, oldest first. */
  readonly scanRuns: (scanId: string) => readonly ScanRunRecord[];

  /** Fenced: persists one completed group atomically — findings stamped
   * with the group's sha256 as their content version (PK includes it, so
   * a re-found finding under changed bytes is a new row, not swallowed
   * by OR IGNORE), one latest-wins file row per group path, and
   * resumeKeys into groups_done attributed to `runId`. Idempotent. */
  readonly recordGroup: (
    scanId: string,
    group: GroupCompleted,
    o?: { readonly owner?: string; readonly runId?: number },
  ) => void;
  /** Fenced: persists the pure read-phase verdicts — files rejected
   * before they could form a dedupe group or that failed to read. No
   * findings and no groups_done keys. Converges like recordGroup. */
  readonly recordReadVerdicts: (
    scanId: string,
    files: readonly FileVerdict[],
    o?: { readonly owner?: string },
  ) => void;
  /** Fenced: merges `{detectorId: "skipped"}` into streams_json of the
   * listed EXISTING file rows (stored paths absent from the current
   * index — a stream run cannot check them). Verdict is untouched. */
  readonly mergeStreamSkipped: (
    scanId: string,
    detectorId: DetectorId,
    paths: readonly string[],
    owner?: string,
  ) => void;
  /** Fenced, atomic first write of the tracked paths and Git modes before
   * detector dispatch. The completion marker also records an empty
   * manifest; an existing completed manifest cannot be replaced. */
  readonly recordManifest: (
    scanId: string,
    entries: readonly ScanManifestPath[],
    owner?: string,
  ) => void;
  /** Fenced, atomic fill of SHA-256 values for original manifest paths.
   * Existing hashes are immutable and unknown paths are ignored. */
  readonly recordManifestHashes: (
    scanId: string,
    hashes: readonly ScanManifestHash[],
    owner?: string,
  ) => void;
  /** Complete original tracked-path snapshot; undefined means absent or
   * a legacy/incomplete scan, while an empty array is a complete empty
   * snapshot. An optional limit bounds the sorted rows read from storage. */
  readonly manifest: (
    scanId: string,
    limit?: number,
  ) => readonly ScanManifestEntry[] | undefined;
  /** Point lookup in the manifest: undefined = no complete manifest,
   * null = complete manifest without `path`. */
  readonly manifestEntry: (
    scanId: string,
    path: string,
  ) => ScanManifestEntry | null | undefined;
  /** Historical judgment overlay rows, keyed by finding_id. */
  readonly judgments: (scanId: string) => ReadonlyMap<string, JudgmentRecord>;

  /** ResumeKey ledger of the scan — feed into `ScanDeps.resume.completed`. */
  readonly completedKeys: (scanId: string) => ReadonlySet<string>;
  /** Keys for one streamKey restricted to runs with a matching
   * fingerprint — a stream run must carry detector_id = streamKey and
   * (when given) detectorFp; a scan run contributes its keys on
   * input_fp alone (its detectors are gated against request.detectors
   * by the caller). Legacy NULL-run_id keys are never returned. */
  readonly completedKeysForStream: (
    scanId: string,
    streamKey: string,
    fp: RunFingerprint,
  ) => ReadonlySet<string>;
  /** Fingerprint-fenced content results a resume feeds into
   * `ScanDeps.resume.completed`. A key with `findings: []` is checked-and-
   * clean evidence; a result is omitted if provenance is ambiguous, a
   * subset cannot claim every OSS finding, or the key has no content hash. */
  readonly storedResultsForStream: (
    scanId: string,
    streamKey: string,
    fp: StoredResultFingerprint,
  ) => ReadonlyMap<string, StoredDetectorResult>;

  /** Fenced soft write: live progress counters plus the v9 per-stream
   * snapshot for the dashboard's poll/SSE, in the same UPDATE with the
   * ownership check. `progressJson` is the whole `progress_json` value
   * (never a patch); absent means "no snapshot". Returns false on lost
   * ownership. */
  readonly updateProgress: (
    scanId: string,
    done: number,
    total: number,
    owner?: string,
    progressJson?: string | null,
  ) => boolean;
  /** Fenced write: replaces the v10 skipped-stream ledger
   * (`stream_state_json`, stream keys only). An empty list stores NULL
   * (no skipped stream). Unlike `progress_json` it survives `resumeScan`
   * — an ordinary resume keeps skipping those streams. Throws on an
   * unknown scan and HistoryOwnershipError on a lost/mismatched owner. */
  readonly setStreamSkipped: (
    scanId: string,
    skipped: readonly string[],
    owner?: string,
  ) => void;
  /** Fenced soft write: terminal status, finished_at, summary JSON;
   * closes the scan's latest open kind='scan' run with the same status
   * and merges `runDetail` into its detail_json. One-shot: throws on a
   * scan no longer running — a repeated finish must not double-merge
   * usage or move the terminal fields. False on lost owner. */
  readonly finishScan: (
    scanId: string,
    status: ScanFinishStatus,
    summary: unknown,
    finishedAt: number,
    o?: { readonly owner?: string; readonly runDetail?: unknown },
  ) => boolean;

  /** Newest-first page of the scan list (started_at desc, rowid desc). */
  readonly listScans: (query: ListScansQuery) => readonly ScanRecord[];
  readonly getScan: (scanId: string) => ScanRecord | undefined;
  /** All stored findings of a scan, rehydrated into domain Findings —
   * the raw audit rows including superseded/legacy versions. */
  readonly findings: (scanId: string) => readonly Finding[];
  /** Findings live on the scan's CURRENT file versions: at least one
   * attributed path must still carry files.sha256 = group_sha256; the
   * returned paths are narrowed to the live subset. legacy:unknown rows
   * can never match and stay out. */
  readonly consolidatedFindings: (scanId: string) => readonly Finding[];
  /** All stored file rows of a scan, ordered by path. */
  readonly files: (scanId: string) => readonly HistoryFileRow[];
  /** File rows plus the ids of findings live on each path's current
   * content version. */
  readonly consolidatedFiles: (
    scanId: string,
  ) => readonly ConsolidatedFileRow[];
  /** Findings rows with no live path — superseded versions and
   * legacy:unknown entries excluded from consolidated reads. */
  readonly staleFindingsCount: (scanId: string) => number;

  /** PRAGMA user_version — exposed for migration tests. */
  readonly schemaVersion: () => number;
  /** Consistent snapshot of the database to `file` via the node:sqlite
   * module-level backup API — the only read path a portable export may
   * use (spec C7: never query the live db for export). */
  readonly backupTo: (file: string) => Promise<void>;
  readonly close: () => void;
}
