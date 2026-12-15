import { asContext } from "../api-context/api-context-guards.js";
import {
  asCreateScanResult,
  asFsListing,
  asQueue,
  asQueueCancel,
  asQueueTicket,
} from "../api-context/api-fs-queue-guards.js";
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
} from "../api-context/api-guards.js";
import {
  buildQuery,
  contextPath,
  filesPath,
  findingsPath,
  fsPath,
  scansPath,
  seg,
} from "../api-context/api-paths.js";
import type {
  ContextQuery,
  DashboardApi,
  FilesQuery,
  FindingsQuery,
  ScanListQuery,
} from "../api-context/dashboard-api.js";
import type { ApiErrorBody, PlannedFiles, QueueSnapshot } from "../types.js";
import { gateRoutes } from "./http-gate-api.js";

/** Fetch-backed DashboardApi against the frozen loopback contract.
 * Mutations carry `X-Codescan-Request: 1` + JSON content type: a form
 * posted from a foreign tab cannot produce those headers, so the server can
 * reject cross-origin writes without CORS preflight ambiguity. */

/** Transport failures carry no HTTP status; 0 keeps the field a number. */
const NETWORK_ERROR_STATUS = 0;

/** The planned endpoint is new: older servers answer 404 (no plan). */
const NOT_FOUND_STATUS = 404;

export interface ApiError extends Error {
  readonly name: "ApiError";
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
}

export interface ApiErrorInput {
  readonly code: string;
  readonly message: string;
  readonly status: number;
  readonly details?: unknown;
}

/** Build an API error value with an Error prototype, without mutation. */
export const ApiError = ({ code, message, status, details }: ApiErrorInput): ApiError =>
  Object.create(Error.prototype, {
    name: { value: "ApiError", configurable: true, writable: true },
    message: { value: message, configurable: true, writable: true },
    code: { value: code, enumerable: true, configurable: true, writable: true },
    status: { value: status, enumerable: true, configurable: true, writable: true },
    details: { value: details, enumerable: true, configurable: true, writable: true },
  }) as ApiError;

export const isApiError = (value: unknown): value is ApiError => {
  if (
    !(value instanceof Error) ||
    !("code" in value) ||
    !("status" in value) ||
    !("details" in value)
  ) {
    return false;
  }
  return (
    typeof value.code === "string" && typeof value.status === "number" && value.name === "ApiError"
  );
};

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

const errorBodyOf = (text: string): ApiErrorBody | null => {
  try {
    const body: unknown = JSON.parse(text);
    return isErrorBody(body) ? body : null;
  } catch {
    return null;
  }
};

const raiseForStatus = async (response: Response): Promise<void> => {
  if (response.ok) {
    return;
  }
  const body = errorBodyOf(await response.text());
  if (body !== null) {
    throw ApiError({
      code: body.error.code,
      message: body.error.code === "unauthorized" ? UNAUTHORIZED_HINT : body.error.message,
      status: response.status,
      details: body.error.details,
    });
  }
  throw ApiError({
    code: "http-error",
    message: `request failed with HTTP ${String(response.status)}`,
    status: response.status,
  });
};

type GetJson = <T>(path: string, as: (body: unknown) => T) => Promise<T>;
export type PostJson = <T>(path: string, body: unknown, as: (body: unknown) => T) => Promise<T>;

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
    if (isApiError(error) && error.status === NOT_FOUND_STATUS) {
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
      if (isApiError(error) && error.status === NOT_FOUND_STATUS) {
        return null;
      }
      throw error;
    }
  };

const apiRoutes = (getJson: GetJson, getMarkedJson: GetJson, postJson: PostJson): DashboardApi => ({
  health: () => getJson("/health", asHealth),
  streams: (fresh?: boolean) =>
    getMarkedJson(
      `/streams${buildQuery({ check: 1, ...(fresh === true ? { fresh: 1 } : {}) })}`,
      asStreamOptions,
    ),
  listScans: (query: ScanListQuery) => getJson(scansPath(query), asScanListPage),
  scan: (id) => getJson(`/scans/${seg(id)}`, asScanDetail),
  findings: (id, query: FindingsQuery) => getJson(findingsPath(id, query), asFindingsPage),
  files: (id, query: FilesQuery) => getJson(filesPath(id, query), asFilesPage),
  planned: plannedWithFallback(getJson),
  drift: (id) => getJson(`/scans/${seg(id)}/drift`, asDriftInfo),
  context: (scanId, path, query: ContextQuery) =>
    getMarkedJson(contextPath(scanId, path, query), asContext),
  createScan: (request) => postJson("/scans", request, asCreateScanResult),
  fs: (path, hidden) => getJson(fsPath(path, hidden), asFsListing),
  queue: () => queueSnapshot(getJson),
  queueTicket: (ticketId) => getJson(`/queue/${seg(ticketId)}`, asQueueTicket),
  cancelQueued: async (ticketId) => {
    await postJson(`/queue/${seg(ticketId)}/cancel`, {}, asQueueCancel);
  },
  addStream: (id, request) => postJson(`/scans/${seg(id)}/streams`, request, asStreamJob),
  ...gateRoutes(postJson),
  stopScan: (id) => postJson(`/scans/${seg(id)}/stop`, {}, asStopAck),
  exportReport: (id, outDir) => postJson(`/scans/${seg(id)}/report`, { outDir }, asExportResult),
});

/** Parse and validate a success body. A parse failure or a payload that
 * fails the route's structural guard is an invalid response, not data the
 * model can safely consume. */
const readJson = async <T>(response: Response, as: (body: unknown) => T): Promise<T> => {
  try {
    return as(await response.json());
  } catch (error) {
    if (isApiError(error)) {
      throw error;
    }
    throw ApiError({
      code: "invalid-response",
      message: `HTTP ${String(response.status)} ${response.url} returned an unexpected payload`,
      status: response.status,
      details: error instanceof Error ? error.message : String(error),
    });
  }
};

interface SendArgs {
  readonly fetchImpl: typeof fetch;
  readonly apiRoot: string;
  readonly path: string;
  readonly init: RequestInit;
}

/** A transport failure (offline host, DNS, reset, CSP) is not an HTTP
 * status: callers get the API's own error type either way. */
const sendWith = async ({ fetchImpl, apiRoot, path, init }: SendArgs): Promise<Response> => {
  try {
    return await fetchImpl(`${apiRoot}${path}`, init);
  } catch (error) {
    throw ApiError({
      code: "network-error",
      message: error instanceof Error ? error.message : String(error),
      status: NETWORK_ERROR_STATUS,
    });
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

interface RequestJsonArgs<T> extends SendArgs {
  readonly as: (body: unknown) => T;
}

const requestJsonWith = async <T>({
  fetchImpl,
  apiRoot,
  path,
  init,
  as,
}: RequestJsonArgs<T>): Promise<T> => {
  const response = await sendWith({ fetchImpl, apiRoot, path, init });
  await raiseForStatus(response);
  return readJson(response, as);
};

export const createHttpApi = (
  fetchImpl: typeof fetch = fetch,
  apiRoot: string = API_ROOT,
): DashboardApi => {
  const getJson: GetJson = <T>(path: string, as: (body: unknown) => T) =>
    requestJsonWith({
      fetchImpl,
      apiRoot,
      path,
      init: { headers: { accept: JSON_TYPE } },
      as,
    });
  const getMarkedJson: GetJson = <T>(path: string, as: (body: unknown) => T) =>
    requestJsonWith({ fetchImpl, apiRoot, path, init: markedGetInit(), as });
  const postJson: PostJson = <T>(
    path: string,
    body: unknown,
    as: (body: unknown) => T,
  ): Promise<T> => requestJsonWith({ fetchImpl, apiRoot, path, init: postInit(body), as });

  return apiRoutes(getJson, getMarkedJson, postJson);
};
