// Vocabulary of the store contract: row shapes, enums and the ownership
// error shared by the store, its row decoders and its consumers. Kept
// separate from history-store.ts so the HistoryStore method surface stays
// scannable; history-store.ts re-exports everything for its callers.

import type {
  Confidence,
  DetectorId,
  GroupCompleted,
  PiPathReason,
  PiPathStatus,
  PiReviewProvenance,
  PiSelectionReason,
  SkipReason,
  Verdict,
} from "@codescan/core";

import type { ScanProgressRecord } from "./scan-progress-json.js";
import type { StreamState } from "./stream-state-json.js";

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
export class HistoryOwnershipError extends Error {
  constructor() {
    super("history: run ownership lost");
    this.name = "HistoryOwnershipError";
  }
}

/** Stream outcome persisted per file — the same union the orchestrator's
 * `GroupScan.perStream` carries ("checked" | "skipped" | "error"). Derived
 * from `GroupCompleted` so this package tracks the core type instead of
 * re-declaring it (the barrel does not re-export `StreamStatus`). */
export type GroupStreamStatus = NonNullable<
  ReturnType<GroupCompleted["scan"]["perStream"]["get"]>
>;

export const GROUP_STREAM_STATUSES = [
  "checked",
  "skipped",
  "error",
] as const satisfies readonly GroupStreamStatus[];

/** The classifier-gate identity that ran the scan — the same literal
 * that folded into configHash (endpoint, model, threshold, the adapter's
 * contract version, timeout and the deployment pin). Stored so a resume
 * can tell "the same gate" from "no gate or another gate" — the hash
 * alone cannot name the drift. */
export interface PiGateRequestIdentity {
  readonly url: string;
  readonly model: string;
  readonly threshold: number;
  readonly questionsVersion: string;
  readonly timeoutMs: number;
  readonly modelRevision?: string;
  readonly routeFingerprint?: string;
}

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
  /** Gate identity of the run — absent on gate-less runs and on rows
   * written before the field existed. */
  readonly piGate?: PiGateRequestIdentity;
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
  /** The immutable non-secret input snapshot; `undefined` on rows written
   * before schema v3 — those scans cannot be fingerprint-matched and are
   * not resumable. */
  readonly request: ScanRequestSnapshot | undefined;
  /** Live per-stream progress snapshot (schema v9); `undefined` when the
   * row carries no `progress_json` (pre-v9 writer or no movement yet). */
  readonly progress: ScanProgressRecord | undefined;
  /** Skipped-stream ledger (schema v10); `undefined` when the row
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
   * verdict and for rows written before schema v2. */
  readonly errorCode: string | undefined;
  /** Per-stream outcomes merged across the group's emissions — a later
   * emission wins per stream (same shape as `GroupScan.perStream`). For
   * read-phase rows every enabled stream reads "skipped": the file never
   * reached detection. */
  readonly streams: ReadonlyMap<DetectorId, GroupStreamStatus>;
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
 * of ownership (spec C3). */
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
