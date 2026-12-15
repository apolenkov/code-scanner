// HTTP API routes for code-scanner ui. Security gating and server
// lifecycle stay in server.ts; request/response DTOs stay in dto.ts.

import type { IncomingMessage, ServerResponse } from "node:http";

import type { ScanRecord } from "@codescan/history";

import { UiApiError } from "../add-stream/api.js";
import type { ContextBlobReader } from "../cache-warning/context.js";
import type { ApiHealth, DriftProbe, UiReadStore } from "../cache-warning/dto.js";
import { listUiDirectories } from "../fs/fs.js";
import { dispatchQueueRoute } from "../queue/queue-routes.js";
import { listScans, scanDetail, streamOptions } from "../read/read-routes.js";
import { sendUiJson } from "../scan-deps/security.js";
import type { StreamChecker } from "../sse/stream-check.js";
import { dispatchScanSubRoute, dispatchStreamRoute, startScan } from "../streams/write-routes.js";
import type { RunManager } from "./run-operations.js";

const HTTP_OK = 200;
const MALFORMED_SEGMENT_MESSAGE = "malformed path segment";
const METHOD_NOT_ALLOWED_CODE = "method-not-allowed";
const METHOD_NOT_ALLOWED_MESSAGE = "method not allowed";
const API_COLLECTION_SEGMENTS = 2;
const API_SCAN_SEGMENTS = 3;
const API_SCAN_SUBROUTE_SEGMENTS = 4;

export interface UiRouteContext {
  readonly store: UiReadStore;
  readonly runManager?: RunManager;
  readonly driftProbe?: DriftProbe;
  /** False under `--no-auth` (empty token): the context endpoint that
   * serves file lines stays closed. */
  readonly contextEnabled: boolean;
  /** Injectable blob reader for the context endpoint; production reads
   * `git cat-file blob` in the scan target. */
  readonly readContextBlob?: ContextBlobReader;
  readonly readJsonBody: (req: IncomingMessage) => Promise<unknown>;
  readonly now: () => number;
  readonly homeDir: () => string;
  /** Probed stream catalog for `GET /api/streams?check=1`; absent in
   * tests that only need the static catalog. */
  readonly streamCheck?: StreamChecker;
}

export type UiProgressHandler = (ctx: UiRouteContext, res: ServerResponse, scanId: string) => void;

export interface RouteExchange {
  readonly ctx: UiRouteContext;
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
}

const decodeSegment = (segment: string): string => {
  const decoded = ((): string => {
    try {
      return decodeURIComponent(segment);
    } catch {
      throw new UiApiError("invalid-request", MALFORMED_SEGMENT_MESSAGE);
    }
  })();
  // The path was split before decoding, so an encoded separator would smuggle
  // a slash (or a NUL) into a single segment.
  if (/[\/\\\0]/.test(decoded)) {
    throw new UiApiError("invalid-request", MALFORMED_SEGMENT_MESSAGE);
  }
  return decoded;
};

export const requireScan = (ctx: UiRouteContext, scanId: string): ScanRecord => {
  const record = ctx.store.getScan(scanId);
  if (record === undefined) {
    throw new UiApiError("not-found", "scan not found");
  }
  return record;
};

const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  res.setHeader("cache-control", "no-store");
  sendUiJson(res, status, body);
};

// ── dispatch ──

const assertGet = (req: IncomingMessage): void => {
  if (req.method !== "GET") {
    throw new UiApiError(METHOD_NOT_ALLOWED_CODE, METHOD_NOT_ALLOWED_MESSAGE);
  }
};

const dispatchScansCollection = async ({ ctx, req, res, url }: RouteExchange): Promise<void> => {
  if (req.method === "GET") {
    listScans(ctx, res, url);
    return;
  }
  if (req.method === "POST") {
    await startScan({ ctx, req, res, url });
    return;
  }
  throw new UiApiError(METHOD_NOT_ALLOWED_CODE, METHOD_NOT_ALLOWED_MESSAGE);
};

const apiSegments = (url: URL): readonly string[] => {
  const segments = url.pathname
    .split("/")
    .filter((segment) => segment !== "")
    .map(decodeSegment);
  if (segments[0] !== "api") {
    throw new UiApiError("not-found", "not found");
  }
  return segments;
};

interface ScanRouteInput {
  readonly progress: UiProgressHandler;
  readonly segments: readonly string[];
  readonly scanId: string;
  readonly subroute: string | undefined;
}

/** Scan-row routes: sub-routes, then the deep stream routes. */
const dispatchScanRoutes = async (
  exchange: RouteExchange,
  { progress, segments, scanId, subroute }: ScanRouteInput,
): Promise<void> => {
  if (segments.length === API_SCAN_SUBROUTE_SEGMENTS && subroute !== undefined) {
    await dispatchScanSubRoute({ exchange, progress, scanId, sub: subroute });
    return;
  }
  const handled = await dispatchStreamRoute(exchange, segments);
  if (!handled) throw new UiApiError("not-found", "not found");
};

interface HeadRouteInput {
  readonly segments: readonly string[];
  readonly resource: string | undefined;
  readonly scanId: string | undefined;
}

/** Collection and detail routes: queue, collections, then one scan.
 * Returns true when a handler ran. */
const dispatchHeadRoutes = async (
  exchange: RouteExchange,
  { segments, resource, scanId }: HeadRouteInput,
): Promise<boolean> => {
  if (resource === "queue") {
    await dispatchQueueRoute({ ...exchange, segments });
    return true;
  }
  if (
    segments.length === API_COLLECTION_SEGMENTS &&
    (await dispatchCollectionResource(exchange, resource))
  ) {
    return true;
  }
  if (segments.length === API_SCAN_SEGMENTS && resource === "scans" && scanId !== undefined) {
    assertGet(exchange.req);
    scanDetail(exchange.ctx, exchange.res, scanId);
    return true;
  }
  return false;
};

interface ApiDispatchInput extends RouteExchange {
  readonly progress: UiProgressHandler;
}

const dispatchApi = async (exchange: RouteExchange, progress: UiProgressHandler): Promise<void> => {
  const segments = apiSegments(exchange.url);
  const [, resource, scanId, subroute] = segments;
  if (await dispatchHeadRoutes(exchange, { segments, resource, scanId })) {
    return;
  }
  if (resource !== "scans" || scanId === undefined) {
    throw new UiApiError("not-found", "not found");
  }
  await dispatchScanRoutes(exchange, { progress, segments, scanId, subroute });
};

const fsListing = async ({ ctx, req, res, url }: RouteExchange): Promise<boolean> => {
  assertGet(req);
  if (!ctx.contextEnabled) {
    throw new UiApiError("auth-required", "folder browsing needs a token");
  }
  sendJson(res, HTTP_OK, await listUiDirectories(url, ctx.homeDir));
  return true;
};

const healthResponse = ({ ctx, req, res }: RouteExchange): boolean => {
  assertGet(req);
  sendJson(res, HTTP_OK, {
    ok: true,
    context: ctx.contextEnabled,
  } satisfies ApiHealth);
  return true;
};

const streamsResponse = async (exchange: RouteExchange): Promise<boolean> => {
  assertGet(exchange.req);
  await streamOptions(exchange);
  return true;
};

const dispatchCollectionResource = async (
  exchange: RouteExchange,
  resource: string | undefined,
): Promise<boolean> => {
  if (resource === "fs") return fsListing(exchange);
  if (resource === "health") return healthResponse(exchange);
  if (resource === "streams") return streamsResponse(exchange);
  if (resource === "scans") {
    await dispatchScansCollection(exchange);
    return true;
  }
  return false;
};

export const dispatchUiApi = ({ progress, ...exchange }: ApiDispatchInput): Promise<void> =>
  dispatchApi(exchange, progress);
