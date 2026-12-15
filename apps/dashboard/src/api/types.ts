import type {
  ApiFileRow,
  ApiScanSummaryBase,
  GateDto,
  OssTool,
  ProgressDto,
  ProgressPhase,
  ScanLifecycleStatus,
  ScanRequestBase,
  ScanStopReason,
  ScanUsage,
  SeverityCounts,
  StreamCoverage,
} from "@codescan/core";
import type { PiCoverageSummary, PiProvenanceSummary, ViewerFinding } from "@codescan/viewer";

export type { ApiFileRow, GateDto, ProgressDto, StreamCoverage };
export type { DriftInfo } from "@codescan/core";

/** Frozen UI↔server contract (spec dashboard-history). Kept in step with the server DTOs in `apps/cli/src/ui/cache-warning/dto.ts`
 * by the type-level check in `contract-sync.test.ts` (`pnpm typecheck` fails
 * on drift); runtime shapes are checked by `api-guards.ts`. */

export type ScanStatus = ScanLifecycleStatus;

export type StopReason = ScanStopReason;

export interface ScanCounts {
  readonly findings: number;
  readonly flagged: number;
  readonly files: number;
  /** Findings per severity; absent from servers older than this field. */
  readonly bySeverity?: SeverityCounts;
}

export interface ApiScanSummary extends ApiScanSummaryBase {
  readonly counts: ScanCounts;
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

export interface ScanRequest extends ScanRequestBase {
  readonly ossTools?: readonly string[];
}

/** Scan detail = summary + catalog metadata. */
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

export interface StreamOptions {
  readonly options: readonly StreamOption[];
}

export type PhaseEntry = ProgressPhase;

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
} from "./api-context/fs-queue-types.js";
