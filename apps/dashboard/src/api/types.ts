import type {
  DetectorId,
  OssTool,
  PiPathReason,
  PiSelectionReason,
  ScanUsage,
  Verdict,
} from "@codescan/core";
import type {
  PiCoverageSummary,
  PiGateSummary,
  PiProvenanceSummary,
  ViewerFinding,
} from "@codescan/viewer";

/** Frozen UI↔server contract (docs/superpowers/plans/2026-09-22-dashboard-history.md
 * "API surface"). Kept in step with the server DTOs in `apps/cli/src/ui-dto.ts`
 * by the type-level check in `contract-sync.test.ts` (`pnpm typecheck` fails
 * on drift); runtime shapes are checked by `api-guards.ts`. */

export type ScanStatus =
  "running" | "completed" | "stopped-manual" | "stopped-deadline" | "failed";

export type StopReason = "deadline" | "manual";

export interface ScanProgress {
  readonly done: number;
  readonly total: number;
}

export interface ScanCounts {
  readonly findings: number;
  readonly flagged: number;
  readonly files: number;
  /** Findings per severity; absent from servers older than this field. */
  readonly bySeverity?: {
    readonly high: number;
    readonly medium: number;
    readonly low: number;
  };
}

export interface ApiScanSummary {
  readonly id: string;
  readonly targetDir: string;
  readonly repoName: string;
  readonly head?: string;
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly status: ScanStatus;
  readonly stopReason?: StopReason;
  /** Status running but no live lease: the writer crashed. Resumable. */
  readonly interrupted?: boolean;
  readonly streams: readonly DetectorId[];
  readonly progress: ScanProgress;
  readonly counts: ScanCounts;
  /** Per-stream file coverage for the honest history badge. Absent on
   * servers older than the field — the list then keeps the raw status. */
  readonly coverage?: Readonly<Record<string, StreamCoverage>>;
}

export interface StreamCoverage {
  readonly checked: number;
  readonly skipped: number;
  readonly errors: number;
}

export interface StreamRun {
  readonly runId: number;
  readonly kind: "scan" | "stream";
  readonly detectorId?: string;
  readonly streamKey?: `oss:${OssTool}`;
  readonly status: ScanStatus;
  readonly startedAt: number;
  readonly finishedAt?: number;
}

export interface AddedStream {
  readonly detectorId: string;
  readonly at: number;
}

export interface ScanRequest {
  readonly streams: readonly DetectorId[];
  readonly ossTools?: readonly string[];
  readonly judge?: "jev" | "off";
  readonly deadlineAt?: string;
  readonly detectors?: readonly string[];
}

/** Scan detail = summary + catalog metadata (plan §API surface). */
/** One stream's gate lane (server-computed): `skipped` while the scan
 * runs, `awaiting-finish` once it ended with the stream skipped,
 * `retrying` while a retry job is live or tails wait for one. */
export interface GateDto {
  readonly state:
    "running" | "ok" | "errors" | "skipped" | "awaiting-finish" | "retrying";
  readonly errors: number;
  readonly pendingFiles: number;
  readonly attempt?: number;
  readonly maxAttempts?: number;
  readonly lastError?: string;
}

export interface ApiScanDetail extends ApiScanSummary {
  readonly cachePermissionsWarning?: boolean;
  /** Exact full-ledger path intersection; absent on older servers. */
  readonly checkedByAll?: number;
  /** Per-stream gate lanes; absent on servers older than the field. */
  readonly gates?: Readonly<Record<string, GateDto>>;
  readonly coverage: Readonly<Record<string, StreamCoverage>>;
  readonly usage: ScanUsage | null;
  readonly configHash: string;
  readonly request: ScanRequest | null;
  readonly reveal: boolean;
  readonly addedStreams: readonly AddedStream[];
  readonly runs: readonly StreamRun[];
  /** Current scan or add-stream progress, even after the scan row is terminal. */
  readonly activeJob: ProgressDto | null;
  readonly staleFindings: number;
  readonly headNow?: string;
  readonly filesChanged?: number;
  /** Aggregate Pi state; path-level state remains on paginated file rows. */
  readonly piCoverage?: PiCoverageSummary;
  /** Deployment identity, including an explicit unknown revision when enabled. */
  readonly piProvenance?: PiProvenanceSummary | null;
  /** The resolved Pi-gate block — absent for runs older than the gate
   * report or for scans that never answered the gate question. */
  readonly piGate?: PiGateSummary;
}

/** Wire row from history. The catalog adapts it to FileVerdict at its UI edge. */
export interface ApiFileRow {
  readonly path: string;
  readonly sha256: string;
  readonly verdict: Verdict;
  readonly skipReason?: string;
  readonly errorCode?: string;
  readonly streams: Readonly<Record<string, string>>;
  /** Per oss-tool file state (`gitleaks`/`fio` → checked/skipped/error).
   * Present when the server knows it; absent on old servers — the UI
   * then falls back to the oss stream state with a "via oss" note. */
  readonly tools?: Readonly<Record<string, string>>;
  readonly piStatus?: "checked" | "not-selected" | "error" | "technical-skip";
  readonly piReason?: PiPathReason;
  readonly piSelectionReason?: PiSelectionReason;
}

export interface ScanListPage {
  readonly scans: readonly ApiScanSummary[];
  readonly total: number;
}

export interface FindingsPage {
  readonly items: readonly ViewerFinding[];
  readonly total: number;
}

export interface FilesPage {
  readonly items: readonly ApiFileRow[];
  readonly total: number;
}

/** `GET /health`: liveness plus whether the context endpoint serves
 * file lines (false under `--no-auth`; absent on older servers). */
export interface Health {
  readonly ok: boolean;
  readonly context?: boolean;
}

/** One file line of a finding-context window. */
export interface ContextLine {
  readonly n: number;
  readonly text: string;
  readonly truncated: boolean;
}

/** Hit span the window was cut around (1-based, inclusive). */
export interface ContextHit {
  readonly start: number;
  readonly end: number;
}

/** Finding-context response: window lines plus the sha256 of the decoded
 * blob text the line numbers refer to. Kept in component memory only. */
export interface ContextResponse {
  readonly hit: ContextHit;
  readonly hitLine: number;
  readonly fileSha: string;
  readonly lines: readonly ContextLine[];
}

/** Planned scan scope: every file the scan will read. Servers older than
 * this endpoint answer 404 — the client then shows no per-folder percent. */
export interface PlannedFiles {
  readonly paths: readonly string[];
  readonly truncated: boolean;
}

export interface StreamOption {
  readonly id: string;
  readonly label: string;
  readonly kind: "detector";
  /** Sub-tool selection, only for the oss stream (gitleaks / fio). */
  readonly tools?: readonly string[];
  readonly preflight?: {
    readonly ok: boolean;
    readonly state?: "ok" | "unavailable" | "unknown";
    readonly reason?: string;
    readonly checkedAt?: number;
  };
  readonly toolPreflight?: Readonly<
    Record<
      string,
      {
        readonly ok: boolean;
        readonly state?: "ok" | "unavailable" | "unknown";
        readonly reason?: string;
        readonly checkedAt?: number;
      }
    >
  >;
}

export interface GateStatus {
  readonly state: "running" | "down" | "off" | "unpinned" | "pin-mismatch";
  readonly reason: string;
  readonly revision?: string;
}

export interface StreamOptions {
  readonly options: readonly StreamOption[];
  readonly gate?: GateStatus;
}

/** Worktree drift of a stored scan vs the repo's current state. */
export interface DriftInfo {
  readonly headThen: string | null;
  readonly headNow: string | null;
  readonly filesAdded: number;
  readonly filesRemoved: number;
  readonly filesModified: number;
}

export interface PhaseEntry {
  readonly name: string;
  readonly detail?: string;
}

/** `progress` SSE event payload. */
export interface ProgressDto {
  /** Exact full-ledger path intersection; absent on older servers. */
  readonly checkedByAll?: number;
  readonly done: number;
  readonly total: number;
  readonly perStream: Readonly<Record<string, StreamCoverage>>;
  /** Epoch ms of the last change in the stream's checked/skipped/errors counters; absent until the stream first moves. */
  readonly streamActivity?: Readonly<Record<string, number>>;
  /** Gate lanes on enriched snapshots; live ticks may omit it. */
  readonly gates?: Readonly<Record<string, GateDto>>;
  readonly phase: PhaseEntry;
  readonly at: number;
  /** File-unit denominator for per-stream counters. Absent on servers
   * older than the field — clients fall back to group `total`. */
  readonly files?: number;
}

/** Terminal `done` SSE event payload. */
export interface DoneDto {
  readonly status: ScanStatus;
  readonly at: number;
}

export interface ApiErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
  };
}

export interface CreateScanRequest {
  readonly targetDir: string;
  readonly streams: readonly string[];
  readonly ossTools?: readonly string[];
  readonly deadlineAt?: string;
  readonly resumeFrom?: string;
  readonly acknowledgeDrift?: true;
  readonly reveal?: boolean;
}

export interface AddStreamRequest {
  readonly detectorId: string;
  readonly ossTools?: readonly string[];
  readonly acknowledgeDrift?: true;
}

export type {
  FsEntry,
  FsListing,
  QueueActive,
  QueuedScan,
  QueueItem,
  QueueSnapshot,
  QueueTicket,
} from "./fs-queue-types.js";
