import type {
  AddStreamRequest,
  ApiScanDetail,
  ContextResponse,
  CreateScanRequest,
  DriftInfo,
  FilesPage,
  FindingsPage,
  FsListing,
  Health,
  PlannedFiles,
  QueuedScan,
  QueueSnapshot,
  QueueTicket,
  ScanListPage,
  ScanStatus,
  StreamOptions,
} from "../types.js";

/** The dashboard's data port (frozen contract §API surface). Views depend on
 * this interface; `http-api.ts` implements it over fetch, tests over mocks. */

export interface ScanListQuery {
  readonly limit?: number;
  readonly offset?: number;
  readonly status?: string;
  readonly repo?: string;
}

export interface FindingsQuery {
  readonly kind?: string;
  readonly detector?: string;
  readonly severity?: string;
  readonly q?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface FilesQuery {
  readonly verdict?: string;
  readonly directory?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface ScanCreated {
  readonly id: string;
}

/** `POST /api/scans` answers 201 with a scan id when the slot is free
 * or 202 with a queue ticket when another scan runs. */
export type CreateScanResult = ScanCreated | QueuedScan;

export interface ContextQuery {
  readonly line: number;
  readonly radius?: number;
}

/** Narrow a create-scan answer to the queued branch. */
export const isQueuedScan = (result: CreateScanResult): result is QueuedScan =>
  "queued" in result && result.queued;

export interface StreamJob {
  readonly jobId: number;
}

export interface StopAck {
  readonly status: "stopping";
}

/** `POST .../streams/:stream/skip` answers 200 with the skipped stream. */
export interface SkipAck {
  readonly skipped: string;
}

export interface ExportResult {
  readonly outDir: string;
  readonly files: readonly string[];
}

export interface DashboardApi {
  readonly health: () => Promise<Health>;
  readonly streams: (fresh?: boolean) => Promise<StreamOptions>;
  readonly listScans: (query: ScanListQuery) => Promise<ScanListPage>;
  readonly scan: (id: string) => Promise<ApiScanDetail>;
  readonly findings: (id: string, query: FindingsQuery) => Promise<FindingsPage>;
  readonly files: (id: string, query: FilesQuery) => Promise<FilesPage>;
  /** Planned scope for per-folder progress; null when the server
   * predates the endpoint (404) — never an error in the UI. */
  readonly planned: (id: string) => Promise<PlannedFiles | null>;
  readonly drift: (id: string) => Promise<DriftInfo>;
  /** Finding-context window for one line; the server cuts ±radius
   * (default 3) around it. Serves file lines — nothing is stored. */
  readonly context: (scanId: string, path: string, query: ContextQuery) => Promise<ContextResponse>;
  readonly createScan: (request: CreateScanRequest) => Promise<CreateScanResult>;
  /** Directory listing inside the home root for the folder browser. */
  readonly fs: (path?: string, hidden?: boolean) => Promise<FsListing>;
  /** Queue snapshot: waiting tickets plus the active scan, if any. */
  readonly queue: () => Promise<QueueSnapshot>;
  /** One ticket's state: queued position, started scan, or outcome. */
  readonly queueTicket: (ticketId: string) => Promise<QueueTicket>;
  /** Cancel a waiting ticket; rejects with `not-queued` once started. */
  readonly cancelQueued: (ticketId: string) => Promise<void>;
  readonly addStream: (id: string, request: AddStreamRequest) => Promise<StreamJob>;
  /** Interrupts one stream of a running scan; the rest run on. */
  readonly skipStream: (id: string, stream: string) => Promise<SkipAck>;
  /** Re-runs one stream's tails; also clears its skipped flag (Skip's Undo). */
  readonly retryStream: (id: string, stream: string) => Promise<StreamJob>;
  /** Re-runs every skipped stream, one job at a time. */
  readonly finishSkipped: (id: string) => Promise<StreamJob>;
  readonly stopScan: (id: string) => Promise<StopAck>;
  readonly exportReport: (id: string, outDir?: string) => Promise<ExportResult>;
}

/** Terminal scan statuses — a scan in one of these never updates again. */
const TERMINAL_STATUSES: ReadonlySet<ScanStatus> = new Set<ScanStatus>([
  "completed",
  "stopped-manual",
  "stopped-deadline",
  "failed",
]);

export const isTerminalStatus = (status: string): boolean =>
  // The set is typed over the union so a new status fails typecheck here;
  // the incoming value is still an arbitrary wire string.
  (TERMINAL_STATUSES as ReadonlySet<string>).has(status);

/** Upper bound for catalog rows loaded client-side to cap memory and render cost. */
export const CATALOG_ROW_CAP = 20_000;

/** Page size for catalog/list pagination requests. */
export const PAGE_SIZE = 100;
export const FINDINGS_PAGE_SIZE = 1000;
/** File rows per request: the tree needs the whole catalog, and the server
 * serves up to CATALOG_ROW_CAP rows per request. */
export const FILES_PAGE_SIZE = 5000;
