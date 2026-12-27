// Vocabulary of the store contract: row shapes, enums and the ownership
// error shared by the store, its row decoders and its consumers. Kept
// separate from history-store.ts so the HistoryStore method surface stays
// scannable; history-store.ts re-exports everything for its callers.

import type {
  Confidence,
  DetectorId,
  GroupCompleted,
  OssTool,
  PiPathReason,
  PiPathStatus,
  PiReviewProvenance,
  PiSelectionReason,
  SkipReason,
  Verdict,
} from "@codescan/core";

import type { ScanProgressRecord } from "./json-columns/scan-progress-json.js";
import type { StreamState } from "./json-columns/stream-state-json.js";

/** Lifecycle states of a scan row. Core `ScanStatus` covers only the
 * graceful orchestration outcomes; history adds `running` (the row exists
 * between openScan and finishScan) and `failed` (the run died before a
 * graceful stop could be recorded). */
export const HISTORY_SCAN_STATUSES = [
  "running",
  "completed",
  "stopped-manual",
  "stopped-deadline",
  "failed",
] as const;

export type HistoryScanStatus = (typeof HISTORY_SCAN_STATUSES)[number];

/** Statuses `finishScan`/`finishScanRun` accept — a scan leaves `running`
 * but never returns to it. */
export type ScanFinishStatus = Exclude<HistoryScanStatus, "running">;

export const SCAN_RUN_KINDS = ["scan", "stream"] as const;
export type ScanRunKind = (typeof SCAN_RUN_KINDS)[number];

/** Hard writes throw this when the token no longer owns run_lock. */
export interface HistoryOwnershipError extends Error {
  readonly name: "HistoryOwnershipError";
}

const ownershipErrorPrototype = Object.create(Error.prototype, {
  name: { value: "HistoryOwnershipError" },
}) as HistoryOwnershipError;

const ownershipErrorCtor = function (): HistoryOwnershipError {
  return Reflect.construct(
    Error,
    ["history: run ownership lost"],
    ownershipErrorCtor,
  ) as HistoryOwnershipError;
};

Reflect.set(ownershipErrorCtor, "prototype", ownershipErrorPrototype);
Reflect.defineProperty(ownershipErrorCtor, "name", { value: "HistoryOwnershipError" });
Reflect.defineProperty(ownershipErrorPrototype, "constructor", {
  value: ownershipErrorCtor,
  writable: true,
  configurable: true,
});

export const HistoryOwnershipError = ownershipErrorCtor as unknown as {
  new (): HistoryOwnershipError;
  readonly prototype: HistoryOwnershipError;
};

/** Stream outcome persisted per file — the same union the orchestrator's
 * `GroupScan.perStream` carries ("checked" | "skipped" | "error"). Derived
 * from `GroupCompleted` so this package tracks the core type instead of
 * re-declaring it (the barrel does not re-export `StreamStatus`). */
export type GroupStreamStatus = NonNullable<ReturnType<GroupCompleted["scan"]["perStream"]["get"]>>;

export const GROUP_STREAM_STATUSES = [
  "checked",
  "skipped",
  "error",
] as const satisfies readonly GroupStreamStatus[];

/** Snapshot of the run's NON-SECRET inputs, written once into
 * scans.request_json at openScan and never updated. Sensitive inputs
 * (internalDomains/roster/customSpecs values, env) are covered only by
 * their inputHashes/configHash fingerprints — never stored. `detectors`
 * is the sorted "id@version" list of the detectors actually built (the
 * oss entry carries the gitleaks binary digest when active). */
export interface ScanRequestSnapshot {
  readonly v: 1;
  readonly streams: readonly DetectorId[];
  /** Opt-in gitleaks/fio selection for the oss stream. */
  readonly ossTools?: readonly string[];
  /** Kept optional so older scan metadata can still be displayed/exported. */
  readonly judge?: "jev" | "off";
  /** ISO-8601 deadline selected for the run, if any. */
  readonly deadlineAt?: string;
  readonly piMaxFiles?: number;
  readonly piMode?: "full" | "triage";
  readonly piTriageThreshold?: number;
  readonly piReviewProvenance?: PiReviewProvenance;
  readonly maxFileBytes: number;
  /** Per-field sha256 of the canonical sensitive inputs — lets a drift
   * error name the field without revealing its value. */
  readonly inputHashes: {
    readonly internalDomains: string;
    readonly roster: string;
    readonly customSpecs: string;
  };
  readonly detectors: readonly string[];
}

/** Parameters of `openScan` — the header row written when a run starts. */
export interface OpenScanInput {
  /** Scan id chosen by the caller; resuming a scan reuses the same id so
   * groups_done/findings/files keep accumulating under one row. */
  readonly id: string;
  readonly targetDir: string;
  /** HEAD commit of the target when it is a git checkout. */
  readonly headSha?: string;
  /** Streams enabled for the run; finishScanRun(markStream) grows it on
   * a completed stream run over an existing scan. */
  readonly streams: readonly DetectorId[];
  readonly configHash: string;
  /** `--reveal` run: findings persist as metadata with excerpt "…". */
  readonly reveal: boolean;
  /** Initial progress_total (dedupe groups known after read phase). */
  readonly total: number;
  /** Epoch ms on the caller's clock. */
  readonly startedAt: number;
  /** Non-secret input snapshot persisted immutably for resume/fingerprint
   * checks. Optional for the unfenced report-db path (per-report
   * findings.db is never resumed); central-history callers must pass it. */
  readonly request?: ScanRequestSnapshot;
}

/** A rehydrated `scans` row. Nullable columns surface as `undefined`;
 * timestamps are epoch ms. */
export interface ScanRecord {
  readonly id: string;
  readonly targetDir: string;
  readonly headSha: string | undefined;
  readonly startedAt: number;
  readonly finishedAt: number | undefined;
  readonly status: HistoryScanStatus;
  readonly streams: readonly DetectorId[];
  readonly configHash: string;
  readonly reveal: boolean;
  readonly progressDone: number;
  readonly progressTotal: number;
  /** Opaque JSON blob written by finishScan (report summary shape). */
  readonly summary: unknown;
  /** The immutable non-secret input snapshot; `undefined` on rows without
   * one — those scans cannot be fingerprint-matched and are not
   * resumable. */
  readonly request: ScanRequestSnapshot | undefined;
  /** Live per-stream progress snapshot; `undefined` when the row carries no
   * `progress_json`. */
  readonly progress: ScanProgressRecord | undefined;
  /** Skipped-stream ledger; `undefined` when the row
   * carries no `stream_state_json` (no skipped stream). */
  readonly streamState: StreamState | undefined;
}

/** A rehydrated `scan_runs` row — one record per scan run or add-stream
 * job over the scan. */
export interface ScanRunRecord {
  readonly id: number;
  readonly scanId: string;
  readonly kind: ScanRunKind;
  /** streamKey of a `stream` run ('oss:fio', 'agw', …); `undefined` on
   * `scan` runs (their baseline lives in request.detectors). */
  readonly streamKey: string | undefined;
  /** "id@version" of the detector the stream run built; `undefined` on
   * `scan` runs. */
  readonly detectorFp: string | undefined;
  /** streamConfigHash of the run's inputs at start — fingerprints
   * roster/domains/customSpecs without storing them. For `scan` runs a
   * copy of scans.config_hash. */
  readonly inputFp: string | undefined;
  readonly status: HistoryScanStatus;
  readonly startedAt: number;
  readonly finishedAt: number | undefined;
  /** progress_done captured at run start (what a resume already had). */
  readonly doneAtStart: number;
  readonly doneAtEnd: number | undefined;
  /** Non-secret run detail (drift, contentChanged, usage, diagnostics). */
  readonly detail: unknown;
}

/** Tracked target path captured before detector dispatch. `mode` is the
 * Git file mode (regular file, executable, symlink, or gitlink). */
export interface ScanManifestPath {
  readonly path: string;
  readonly mode: number;
}

/** Content hash learned after the initial tracked-path snapshot. */
export interface ScanManifestHash {
  readonly path: string;
  readonly sha256: string;
}

/** A path from the immutable scan manifest, optionally with its first
 * observed content hash. */
export interface ScanManifestEntry extends ScanManifestPath {
  readonly sha256?: string;
}

/** A rehydrated `files` row — the per-path verdict of a completed group
 * or a pure read-phase verdict. */
export interface HistoryFileRow {
  readonly path: string;
  readonly sha256: string;
  readonly verdict: Verdict;
  readonly skipReason: SkipReason | undefined;
  /** Typed code behind an `error` verdict — the group's sanitized
   * `GroupScan.errorCode` or a read-phase FileSourceError code
   * (`file-stat-failed`/`file-read-failed`); undefined for any other
   * verdict and for rows that stored none. */
  readonly errorCode: string | undefined;
  /** Per-stream outcomes merged across the group's emissions — a later
   * emission wins per stream (same shape as `GroupScan.perStream`). For
   * read-phase rows every enabled stream reads "skipped": the file never
   * reached detection. */
  readonly streams: ReadonlyMap<DetectorId, GroupStreamStatus>;
  /** Per-tool marks for this content only. Absent on legacy rows. */
  readonly ossStates?: ReadonlyMap<OssTool, GroupStreamStatus>;
  /** Pi review outcome is independent from the file-level verdict. */
  readonly piStatus?: PiPathStatus;
  readonly piReason?: PiPathReason;
  readonly piSelectionReason?: PiSelectionReason;
}

/** consolidatedFiles row — the file row plus ids of findings still live
 * on the path's current content version (files.sha256 =
 * findings.group_sha256). */
export interface ConsolidatedFileRow extends HistoryFileRow {
  readonly findingIds: readonly string[];
}

/** A judgments overlay row, applied only while input_hash and judge_fp
 * still match the request being served. */
export interface JudgmentRecord {
  readonly inputHash: string;
  readonly judgeFp: string;
  readonly confidence: Confidence;
}

/** What pulseRun reports — heartbeat is a liveness signal, never proof
 * of ownership. */
export interface RunLockPulse {
  readonly owned: boolean;
  readonly stopRequested: boolean;
}

/** Lock observation for foreign processes — the owner token is never
 * exposed. */
export interface RunLockSnapshot {
  readonly live: boolean;
  readonly stopRequested: boolean;
  readonly heartbeatAt: number;
  readonly pid: number;
}

/** Run-lock operations shared by the store contract and the lock impl. */
export interface RunLockOperations {
  /** Atomically acquires the singleton run lock: succeeds when no row
   * exists, the row's heartbeat is older than staleMs, or the same owner
   * already holds it (re-acquire refreshes). Returns the owner token on
   * success, `undefined` while a foreign live owner holds the lock. */
  readonly acquireRun: (scanId: string, owner: string, staleMs: number) => string | undefined;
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
  readonly lockState: (scanId: string, staleMs?: number) => RunLockSnapshot | undefined;
  /** Observes the live singleton lease even before its scan row exists. */
  readonly currentRun: (staleMs?: number) => { readonly scanId: string } | undefined;
}

/** Fingerprint filter for completedKeysForStream: input_fp is the run's
 * streamConfigHash; detectorFp additionally constrains `stream` runs. */
export interface RunFingerprint {
  readonly inputFp: string;
  readonly detectorFp?: string;
}

/** Stored-result hydration may combine the verified full-scan identity with
 * its derived single-stream identity. The caller must verify the base scan
 * against current inputs before supplying baseInputFp. */
export interface StoredResultFingerprint extends RunFingerprint {
  readonly baseInputFp?: string;
}

export interface ListScansQuery {
  readonly limit: number;
  readonly offset: number;
  /** When present, only scans of this target directory. */
  readonly targetDir?: string;
}

export interface ResumeScanOpts {
  readonly startedAt?: number;
  readonly owner?: string;
  /** Versioned pass after an incompatible resume: the scan moves to the
   * new fingerprint and request snapshot; earlier runs, keys and result
   * rows keep theirs. */
  readonly rebase?: {
    readonly configHash: string;
    readonly request: ScanRequestSnapshot;
  };
}

export interface OpenStreamRunOpts {
  readonly owner?: string;
  readonly startedAt?: number;
  readonly doneAtStart?: number;
  readonly detail?: unknown;
}

export interface FinishScanRunOpts {
  readonly status: ScanFinishStatus;
  readonly finishedAt?: number;
  readonly doneAtEnd?: number;
  readonly owner?: string;
  readonly detail?: unknown;
  readonly markStream?: DetectorId;
}

export interface FinishScanOpts {
  readonly owner?: string;
  readonly runDetail?: unknown;
}

export type OpenStreamRunArgs = [
  scanId: string,
  streamKey: string,
  detectorFp: string,
  inputFp: string,
  o?: OpenStreamRunOpts,
];

export type MergeStreamSkippedArgs = [
  scanId: string,
  detectorId: DetectorId,
  paths: readonly string[],
  owner?: string,
];

export type UpdateProgressArgs = [
  scanId: string,
  done: number,
  total: number,
  owner?: string,
  progressJson?: string | null,
];

export type FinishScanArgs = [
  scanId: string,
  status: ScanFinishStatus,
  summary: unknown,
  finishedAt: number,
  o?: FinishScanOpts,
];
