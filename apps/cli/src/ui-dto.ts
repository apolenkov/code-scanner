// UI API contract types (plan §"API surface (frozen)" + brief §5): the
// DTO shapes and read/write ports behind `code-scanner ui`. Pure types —
// no I/O. The dashboard keeps its own wire copy in
// apps/dashboard/src/api/types.ts; contract-sync.test.ts there fails the
// typecheck when the two drift. P1/P7 implement the ports. Validators/mappers live in ui-api.ts; HTTP plumbing in
// ui-routes.ts; server lifecycle in ui-server.ts.
//
// NOTE: this file is a narrow addition inside the P6 ui-* subsystem —
// the repo's max-lines(250) gate cannot hold contract+logic+transport in
// the four planned files. Recorded in the packet ledger.

import type {
  DetectorId,
  Finding,
  OssTool,
  PiCoverageSummary,
  PiGateSummary,
  PiPathReason,
  PiPathStatus,
  PiReviewProvenance,
  PiSelectionReason,
  ScanUsage,
  StreamCheckVerdict,
  Verdict,
} from "@codescan/core";
import { DETECTOR_IDS, OSS_TOOLS } from "@codescan/core";
import type {
  ConsolidatedFileRow,
  HistoryScanStatus,
  RunLockSnapshot,
  ScanManifestEntry,
  ScanRecord,
  ScanRunKind,
  ScanRunRecord,
} from "@codescan/history";

import type {
  ApiQueue,
  ApiQueueTicket,
  StartScanResult,
} from "./ui-queue-dto.js";

export type { ApiFsEntry, ApiFsListing } from "./ui-fs-dto.js";
export type {
  ApiQueue,
  ApiQueueTicket,
  StartScanResult,
} from "./ui-queue-dto.js";
import type { GateDto } from "./ui-gates.js";

export type { GateDto };

export interface ApiPlannedPaths {
  readonly paths: readonly string[];
  readonly truncated: boolean;
}

export interface UiScanQueue {
  readonly submit: (request: StartScanRequest) => Promise<StartScanResult>;
  readonly snapshot: () => ApiQueue;
  readonly ticket: (ticketId: string) => ApiQueueTicket;
  readonly cancel: (ticketId: string) => void;
}

/** ISO-8601 instant with an explicit timezone: `Date.parse` alone accepts
 * "2026", "12/31/2026" and locale strings, so a timestamp from a request or
 * a snapshot is validated by shape before parsing. */
const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export const isIsoInstant = (value: unknown): value is string =>
  typeof value === "string" && ISO_INSTANT.test(value);

export interface ApiStreamCoverage {
  readonly checked: number;
  readonly skipped: number;
  readonly errors: number;
}

export interface ApiScanCounts {
  readonly findings: number;
  readonly flagged: number;
  readonly files: number;
  readonly bySeverity: {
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
  readonly status: HistoryScanStatus;
  readonly stopReason?: "manual" | "deadline";
  /** True when the row says running but no live lease backs it — the
   * writer died mid-run (crash/kill). The scan can be resumed. */
  readonly interrupted?: boolean;
  readonly streams: readonly DetectorId[];
  readonly progress: { readonly done: number; readonly total: number };
  readonly counts: ApiScanCounts;
  /** Per-stream file coverage (checked/skipped/errors) for the honest
   * history badge — same tally the detail carries. Absent on servers
   * older than the field; the list then falls back to the raw status. */
  readonly coverage?: Readonly<Record<string, ApiStreamCoverage>>;
}

/** One scan_runs row as DTO (P1 v3 seam). */
export interface ApiScanRun {
  readonly runId: number;
  readonly kind: ScanRunKind;
  readonly detectorId?: DetectorId;
  readonly streamKey?: OssStreamKey;
  readonly status: HistoryScanStatus;
  readonly startedAt: number;
  readonly finishedAt?: number;
}

/** scans.request_json — only non-secret fields (C5). */
export interface ApiScanRequest {
  readonly streams: readonly DetectorId[];
  readonly ossTools?: readonly OssTool[];
  readonly judge?: "jev" | "off";
  readonly deadlineAt?: string;
  readonly detectors?: readonly string[];
}

export interface ApiScanDetail extends ApiScanSummary {
  readonly cachePermissionsWarning?: boolean;
  /** Exact full-ledger path intersection; absent on older servers. */
  readonly checkedByAll?: number;
  readonly coverage: Readonly<Record<string, ApiStreamCoverage>>;
  readonly usage: ScanUsage | null;
  readonly configHash: string;
  readonly reveal: boolean;
  readonly request: ApiScanRequest | null;
  readonly addedStreams: readonly { detectorId: DetectorId; at: number }[];
  readonly runs: readonly ApiScanRun[];
  readonly activeJob: ProgressDto | null;
  readonly staleFindings: number;
  readonly headNow?: string;
  readonly filesChanged?: number;
  readonly piCoverage?: PiCoverageSummary;
  readonly piProvenance?: PiReviewProvenance | null;
  readonly piGate?: PiGateSummary;
  /** Per-stream gate lanes (P3) — computed server-side from files,
   * scan_runs, the skipped ledger and the live job. The dashboard keeps
   * its own wire copy; contract-sync.test.ts fails on drift. */
  readonly gates?: Readonly<Record<string, GateDto>>;
}

export interface ApiFileRow {
  readonly path: string;
  readonly sha256: string;
  readonly verdict: Verdict;
  readonly skipReason?: string;
  readonly errorCode?: string;
  readonly streams: Readonly<Record<string, string>>;
  /** Per oss-tool file state derived from `streams.oss` + `errorCode`
   * (gitleaks runs once per repo, fio per file) plus the scan's
   * selected tools — no new history column. Absent on rows without
   * oss or on servers older than the field. */
  readonly tools?: Readonly<Record<string, string>>;
  readonly piStatus?: PiPathStatus;
  readonly piReason?: PiPathReason;
  readonly piSelectionReason?: PiSelectionReason;
}

export interface DriftInfo {
  readonly headThen: string | null;
  readonly headNow: string | null;
  readonly filesAdded: number;
  readonly filesRemoved: number;
  readonly filesModified: number;
}

export interface ApiPhase {
  readonly name: string;
  readonly detail?: string;
}

/** Live progress payload — counters and phase only, never paths/excerpts. */
export interface ProgressDto {
  /** Exact full-ledger path intersection; absent on older servers. */
  readonly checkedByAll?: number;
  readonly done: number;
  readonly total: number;
  readonly perStream: Readonly<Record<string, ApiStreamCoverage>>;
  /** Epoch ms of the last change in the stream's checked/skipped/errors counters; absent until the stream first moves. */
  readonly streamActivity?: Readonly<Record<string, number>>;
  readonly phase: ApiPhase;
  readonly at: number;
  /** File-unit denominator for per-stream counters (sum of group paths +
   * read skips). Absent on snapshots written before the field existed —
   * clients fall back to group `total`. */
  readonly files?: number;
  /** Per-stream gate lanes (P3) — present on snapshots the server
   * enriched (detail, progress polls); live ticks may omit it. */
  readonly gates?: Readonly<Record<string, GateDto>>;
}

export type UiProgressEvent =
  | { readonly type: "progress"; readonly data: ProgressDto }
  | {
      readonly type: "done";
      readonly data: {
        readonly status: HistoryScanStatus;
        readonly at: number;
      };
    };

interface StreamOption {
  readonly id: string;
  readonly label: string;
  readonly kind: "detector";
  readonly tools?: readonly OssTool[];
  readonly preflight?: StreamCheckVerdict;
  readonly toolPreflight?: Readonly<Record<string, StreamCheckVerdict>>;
}

export interface StartScanRequest {
  readonly targetDir: string;
  readonly streams: readonly DetectorId[];
  readonly ossTools?: readonly OssTool[];
  readonly deadlineAt?: string;
  readonly resumeFrom?: string;
  readonly acknowledgeDrift?: boolean;
  readonly reveal?: boolean;
}

export interface AddStreamRequest {
  readonly detectorId: DetectorId;
  readonly ossTools?: readonly OssTool[];
  readonly acknowledgeDrift?: boolean;
}

export interface ExportReportRequest {
  readonly outDir?: string;
}

export interface UiExportResult {
  readonly outDir: string;
  readonly files: readonly string[];
}

import type { OssStreamKey } from "./ui-oss-key.js";
export type { OssStreamKey };
export { isOssStreamKey } from "./ui-oss-key.js";

// The OSS tool universe is owned by the domain (finding-kind.ts); the
// contract re-exports it so consumers have one import surface.
export type { OssTool } from "@codescan/core";
export { OSS_TOOLS } from "@codescan/core";

export interface UiScanListQuery {
  readonly limit: number;
  readonly offset: number;
  readonly repo?: string;
  readonly status?: HistoryScanStatus;
}

export interface UiScanListPage {
  readonly items: readonly ScanRecord[];
  readonly total: number;
}

/** Narrow read port over the typed v3 history API. Findings/files always
 * use the consolidated current-content view. */
export interface UiReadStore {
  readonly listScans: (query: UiScanListQuery) => UiScanListPage;
  readonly getScan: (scanId: string) => ScanRecord | undefined;
  /** Scan-time tracked-file inventory (path, git mode, content sha256);
   * undefined for records written before the manifest existed. */
  readonly manifest: (
    scanId: string,
  ) => readonly ScanManifestEntry[] | undefined;
  /** Point lookup: undefined = no complete manifest, null = path absent. */
  readonly manifestEntry: (
    scanId: string,
    path: string,
  ) => ScanManifestEntry | null | undefined;
  readonly consolidatedFindings: (scanId: string) => readonly Finding[];
  readonly consolidatedFiles: (
    scanId: string,
  ) => readonly ConsolidatedFileRow[];
  readonly scanCounts: (scanId: string) => ApiScanCounts;
  readonly scanCard: (
    record: ScanRecord,
  ) => Pick<ApiScanSummary, "counts" | "coverage">;
  readonly scanRuns: (scanId: string) => readonly ScanRunRecord[];
  readonly staleFindingsCount: (scanId: string) => number;
  readonly lockState: (scanId: string) => RunLockSnapshot | undefined;
}

/** Seam P4 — worktree drift probe (gitHeadSha + worktreeStatus). */
export type DriftProbe = (scan: ScanRecord) => Promise<DriftInfo>;

export type {
  ApiContextLine,
  ApiContextResponse,
  ApiHealth,
} from "./ui-context-dto.js";

/** Static catalog plus probed `?check=1` variant: without `check` no
 * probing; with `?check=1[&fresh=1]` live verdicts (`state` + reason +
 * `checkedAt`) and the classifier `gate` status (5 min cache, single flight,
 * `fresh=1` bypasses). AGW is pinged once with auth; pi without a cheap
 * live call reads as unknown. Reasons name only env vars and origins —
 * never values, URLs or paths outside `piProfileDir`. Probes live on the
 * authenticated scan-start, add-stream and streams-check paths. */
export const defaultStreamOptions = (): readonly StreamOption[] => [
  ...DETECTOR_IDS.map((id) => ({
    id,
    label: id === "oss" ? "oss rules" : id === "agw" ? "agw" : "pi agent",
    kind: "detector" as const,
    ...(id === "oss" ? { tools: [...OSS_TOOLS] } : {}),
  })),
];
