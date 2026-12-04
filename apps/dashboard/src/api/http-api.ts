import { asContext } from "./api-context-guards.js";
import {
  asCreateScanResult,
  asFsListing,
  asQueue,
  asQueueCancel,
  asQueueTicket,
} from "./api-fs-queue-guards.js";
import {
  asDriftInfo,
  asExportResult,
  asFilesPage,
  asFindingsPage,
  asHealth,
  asPlanned,
  asScanDetail,
  asScanListPage,
  asStopAck,
  asStreamJob,
  asStreamOptions,
} from "./api-guards.js";
import {
  buildQuery,
  contextPath,
  filesPath,
  findingsPath,
  fsPath,
  scansPath,
  seg,
} from "./api-paths.js";
import type {
  DashboardApi,
  FilesQuery,
  FindingsQuery,
  ScanListQuery,
} from "./dashboard-api.js";
import { gateRoutes } from "./http-gate-api.js";
import type { ApiErrorBody, PlannedFiles, QueueSnapshot } from "./types.js";

/** Fetch-backed DashboardApi against the frozen loopback contract.
 * Mutations carry `X-Codescan-Request: 1` + JSON content type (C6): a form
 * posted from a foreign tab cannot produce those headers, so the server can
 * reject cross-origin writes without CORS preflight ambiguity. */

/** Transport failures carry no HTTP status; 0 keeps the field a number. */
const NETWORK_ERROR_STATUS = 0;

/** The planned endpoint is new: older servers answer 404 (no plan). */
const NOT_FOUND_STATUS = 404;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(
    code: string,
    message: string,
    status: number,
    details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const UNAUTHORIZED_HINT =
  "Access link missing or expired. Open the link printed by `code-scanner ui` in the terminal.";
const API_ROOT = "/api";
const MUTATION_MARKER = "X-Codescan-Request";
const JSON_TYPE = "application/json";

const isErrorBody = (body: unknown): body is ApiErrorBody => {
  if (typeof body !== "object" || body === null || !("error" in body)) {
    return false;
  }
  const { error } = body as { readonly error: unknown };
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const { code, message } = error as {
    readonly code?: unknown;
    readonly message?: unknown;
  };
  return typeof code === "string" && typeof message === "string";
};

const raiseForStatus = async (response: Response): Promise<void> => {
  if (response.ok) {
    return;
  }
  const text = await response.text();
  try {
    const body: unknown = JSON.parse(text);
    if (isErrorBody(body)) {
      throw new ApiError(
        body.error.code,
        body.error.code === "unauthorized"
          ? UNAUTHORIZED_HINT
          : body.error.message,
        response.status,
        body.error.details,
      );
    }
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    // fall through: body was not JSON
  }
  throw new ApiError(
    "http-error",
    `request failed with HTTP ${response.status}`,
    response.status,
  );
};

type GetJson = <T>(path: string, as: (body: unknown) => T) => Promise<T>;
export type PostJson = <T>(
  path: string,
  body: unknown,
  as: (body: unknown) => T,
) => Promise<T>;

/** GET init for the context endpoint: the same marker the server's
 * cross-site-read gate expects on mutations, so the URL can never be
 * opened by navigation or a bookmark. */
const markedGetInit = (): RequestInit => ({
  headers: { accept: JSON_TYPE, [MUTATION_MARKER]: "1" },
});

/** Queue snapshot with a fallback for older servers: without the queue
 * endpoint a 404 answers an empty snapshot, never an error in the UI. */
const queueSnapshot = async (getJson: GetJson): Promise<QueueSnapshot> => {
  try {
    return await getJson("/queue", asQueue);
  } catch (error) {
    if (error instanceof ApiError && error.status === NOT_FOUND_STATUS) {
      return { items: [], active: null };
    }
    throw error;
  }
};

/** Planned scope with a fallback for older servers: without the endpoint
 * a 404 answers null, never an error in the UI. */
const plannedWithFallback =
  (getJson: GetJson) =>
  async (id: string): Promise<PlannedFiles | null> => {
    try {
      return await getJson(`/scans/${seg(id)}/planned`, asPlanned);
    } catch (error) {
      if (error instanceof ApiError && error.status === NOT_FOUND_STATUS) {
        return null;
      }
      throw error;
    }
  };

const apiRoutes = (
  getJson: GetJson,
  getMarkedJson: GetJson,
  postJson: PostJson,
): DashboardApi => ({
  health: () => getJson("/health", asHealth),
  streams: (fresh?: boolean) =>
    getMarkedJson(
      `/streams${buildQuery({ check: 1, ...(fresh === true ? { fresh: 1 } : {}) })}`,
      asStreamOptions,
    ),
  listScans: (query: ScanListQuery) =>
    getJson(scansPath(query), asScanListPage),
  scan: (id) => getJson(`/scans/${seg(id)}`, asScanDetail),
  findings: (id, query: FindingsQuery) =>
    getJson(findingsPath(id, query), asFindingsPage),
  files: (id, query: FilesQuery) => getJson(filesPath(id, query), asFilesPage),
  planned: plannedWithFallback(getJson),
  drift: (id) => getJson(`/scans/${seg(id)}/drift`, asDriftInfo),
  context: (scanId, path, line, radius) =>
    getMarkedJson(contextPath(scanId, path, line, radius), asContext),
  createScan: (request) => postJson("/scans", request, asCreateScanResult),
  fs: (path, hidden) => getJson(fsPath(path, hidden), asFsListing),
  queue: () => queueSnapshot(getJson),
  queueTicket: (ticketId) => getJson(`/queue/${seg(ticketId)}`, asQueueTicket),
  cancelQueued: async (ticketId) => {
    await postJson(`/queue/${seg(ticketId)}/cancel`, {}, asQueueCancel);
  },
  addStream: (id, request) =>
    postJson(`/scans/${seg(id)}/streams`, request, asStreamJob),
  ...gateRoutes(postJson),
  stopScan: (id) => postJson(`/scans/${seg(id)}/stop`, {}, asStopAck),
  exportReport: (id, outDir) =>
    postJson(`/scans/${seg(id)}/report`, { outDir }, asExportResult),
});

/** Parse and validate a success body. A parse failure or a payload that
 * fails the route's structural guard is an invalid response, not data the
 * model can safely consume. */
const readJson = async <T>(
  response: Response,
  as: (body: unknown) => T,
): Promise<T> => {
  try {
    return as(await response.json());
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(
      "invalid-response",
      `HTTP ${response.status} ${response.url} returned an unexpected payload`,
      response.status,
      error instanceof Error ? error.message : String(error),
    );
  }
};

/** A transport failure (offline host, DNS, reset, CSP) is not an HTTP
 * status: callers get the API's own error type either way. */
const sendWith = async (
  fetchImpl: typeof fetch,
  apiRoot: string,
  path: string,
  init?: RequestInit,
): Promise<Response> => {
  try {
    return await fetchImpl(`${apiRoot}${path}`, init);
  } catch (error) {
    throw new ApiError(
      "network-error",
      error instanceof Error ? error.message : String(error),
      NETWORK_ERROR_STATUS,
    );
  }
};

/** POST init for a mutation: the marker header the server's CSRF gate
 * expects, plus the JSON body (JSON.stringify drops undefined fields, so
 * absent optionals stay absent on the wire). */
const postInit = (body: unknown): RequestInit => ({
  method: "POST",
  headers: {
    accept: JSON_TYPE,
    "content-type": JSON_TYPE,
    [MUTATION_MARKER]: "1",
  },
  body: JSON.stringify(body),
});

const requestJsonWith = async <T>(
  fetchImpl: typeof fetch,
  apiRoot: string,
  path: string,
  init: RequestInit,
  as: (body: unknown) => T,
): Promise<T> => {
  const response = await sendWith(fetchImpl, apiRoot, path, init);
  await raiseForStatus(response);
  return readJson(response, as);
};

export const createHttpApi = (
  fetchImpl: typeof fetch = fetch,
  apiRoot: string = API_ROOT,
): DashboardApi => {
  const getJson: GetJson = <T>(path: string, as: (body: unknown) => T) =>
    requestJsonWith(
      fetchImpl,
      apiRoot,
      path,
      { headers: { accept: JSON_TYPE } },
      as,
    );
  const getMarkedJson: GetJson = <T>(path: string, as: (body: unknown) => T) =>
    requestJsonWith(fetchImpl, apiRoot, path, markedGetInit(), as);
  const postJson: PostJson = <T>(
    path: string,
    body: unknown,
    as: (body: unknown) => T,
  ): Promise<T> =>
    requestJsonWith(fetchImpl, apiRoot, path, postInit(body), as);

  return apiRoutes(getJson, getMarkedJson, postJson);
};
