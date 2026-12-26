// UI API contract types (the shared HTTP API surface): the
// DTO shapes and read/write ports behind `code-scanner ui`. Pure types —
// no I/O. The dashboard keeps its own wire copy in
// apps/dashboard/src/api/types.ts; contract-sync.test.ts there fails the
// typecheck when the two drift. The history store implements the read port,
// the run manager the write port and drift.ts the drift probe. Validators
// and mappers live in api.ts; HTTP plumbing in routes.ts; server lifecycle in
// server.ts.
//
// NOTE: the contract types have their own file because the max-lines(250)
// gate cannot hold contract, logic and transport in one file.
import type {
  ApiFileRow,
  ApiScanSummaryBase,
  DetectorId,
  DriftInfo,
  Finding,
  OssTool,
  PiCoverageSummary,
  PiReviewProvenance,
  ProgressDto,
  ScanRequestBase,
  ScanUsage,
  SeverityCounts,
  StreamCheckVerdict,
  StreamCoverage,
} from "@codescan/core";
import { DETECTOR_IDS, OSS_TOOLS } from "@codescan/core";

import type { RunManager } from "../run-manager/run-operations.js";

export type { ApiFileRow, DriftInfo, ProgressDto };
import type {
  ConsolidatedFileRow,
  HistoryScanStatus,
  RunLockSnapshot,
  ScanManifestEntry,
  ScanRecord,
  ScanRunKind,
  ScanRunRecord,
} from "@codescan/history";

import type { ApiQueue, ApiQueueTicket, StartScanResult } from "../queue/queue-dto.js";

export type { ApiFsEntry, ApiFsListing } from "../fs/fs-dto.js";
export type { ApiQueue, ApiQueueTicket, StartScanResult } from "../queue/queue-dto.js";
import type { GateDto } from "../gates/gates.js";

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
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export const isIsoInstant = (value: unknown): value is string =>
  typeof value === "string" && ISO_INSTANT.test(value);

export type ApiStreamCoverage = StreamCoverage;

export interface ApiScanCounts {
  readonly findings: number;
  readonly flagged: number;
  readonly files: number;
  readonly bySeverity: SeverityCounts;
}

export interface ApiScanSummary extends ApiScanSummaryBase {
  readonly counts: ApiScanCounts;
}

/** One scan_runs row as DTO. */
export interface ApiScanRun {
  readonly runId: number;
  readonly kind: ScanRunKind;
  readonly detectorId?: DetectorId;
  readonly streamKey?: OssStreamKey;
  readonly status: HistoryScanStatus;
  readonly startedAt: number;
  readonly finishedAt?: number;
}

/** scans.request_json — only non-secret fields. */
export interface ApiScanRequest extends ScanRequestBase {
  readonly ossTools?: readonly OssTool[];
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
  /** Per-stream gate lanes — computed server-side from files,
   * scan_runs, the skipped ledger and the live job. The dashboard keeps
   * its own wire copy; contract-sync.test.ts fails on drift. */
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

import type { OssStreamKey } from "./oss-key.js";
export type { OssStreamKey };
export { isOssStreamKey } from "./oss-key.js";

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
  readonly manifest: (scanId: string) => readonly ScanManifestEntry[] | undefined;
  /** Count without loading paths. An absent manifest has no size. */
  readonly manifestSize?: (scanId: string) => number | undefined;
  /** Point lookup: undefined = no complete manifest, null = path absent. */
  readonly manifestEntry: (scanId: string, path: string) => ScanManifestEntry | null | undefined;
  readonly consolidatedFindings: (scanId: string) => readonly Finding[];
  readonly consolidatedFiles: (scanId: string) => readonly ConsolidatedFileRow[];
  readonly completedKeys?: (scanId: string) => ReadonlySet<string>;
  readonly scanCounts: (scanId: string) => ApiScanCounts;
  readonly scanCard: (
    record: ScanRecord,
    manager?: RunManager,
  ) => Pick<ApiScanSummary, "counts" | "coverage" | "outcome" | "interrupted">;
  readonly scanRuns: (scanId: string) => readonly ScanRunRecord[];
  readonly staleFindingsCount: (scanId: string) => number;
  readonly lockState: (scanId: string) => RunLockSnapshot | undefined;
}

/** Worktree drift probe (gitHeadSha + worktreeStatus). */
export type DriftProbe = (scan: ScanRecord) => Promise<DriftInfo>;

export type { ApiContextLine, ApiContextResponse, ApiHealth } from "../context/context-dto.js";

/** Static catalog plus probed `?check=1` variant: without `check` no
 * probing; with `?check=1[&fresh=1]` live verdicts (`state` + reason +
 * `checkedAt`; 5 min cache, single flight, `fresh=1` bypasses). AGW is pinged
 * once with auth; pi without a cheap live call reads as unknown. Reasons name only env vars and origins —
 * never values, URLs or paths outside `piProfileDir`. Probes live on the
 * authenticated scan-start, add-stream and streams-check paths. */
const streamLabel = (id: string): string => {
  if (id === "oss") return "oss rules";
  if (id === "agw") return "agw";
  return "pi agent";
};

export const defaultStreamOptions = (): readonly StreamOption[] => [
  ...DETECTOR_IDS.map((id) => ({
    id,
    label: streamLabel(id),
    kind: "detector" as const,
    ...(id === "oss" ? { tools: [...OSS_TOOLS] } : {}),
  })),
];
