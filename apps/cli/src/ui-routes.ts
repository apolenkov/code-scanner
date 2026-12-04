// HTTP API routes for code-scanner ui. Security gating and server
// lifecycle stay in ui-server.ts; request/response DTOs stay in ui-dto.ts.

import type { IncomingMessage, ServerResponse } from "node:http";

import { UiApiError } from "./ui-api.js";
import type { ContextBlobReader } from "./ui-context.js";
import type { ApiHealth, DriftProbe, UiReadStore } from "./ui-dto.js";
import { listUiDirectories } from "./ui-fs.js";
import { dispatchQueueRoute } from "./ui-queue-routes.js";
import { listScans, scanDetail, streamOptions } from "./ui-read-routes.js";
import type { RunManager } from "./ui-run-operations.js";
import { sendUiJson } from "./ui-security.js";
import type { StreamChecker } from "./ui-stream-check.js";
import {
  dispatchScanSubRoute,
  dispatchStreamRoute,
  startScan,
} from "./ui-write-routes.js";

const HTTP_OK = 200;
const HTTP_GET = "GET";
const HTTP_POST = "POST";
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

export type UiProgressHandler = (
  ctx: UiRouteContext,
  res: ServerResponse,
  scanId: string,
) => void;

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

export const requireScan = (ctx: UiRouteContext, scanId: string) => {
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

const dispatchScansCollection = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> => {
  switch (req.method) {
    case HTTP_GET:
      listScans(ctx, res, url);
      return;
    case HTTP_POST:
      await startScan(ctx, req, res);
      return;
    default:
      throw new UiApiError(METHOD_NOT_ALLOWED_CODE, METHOD_NOT_ALLOWED_MESSAGE);
  }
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

/** Scan-row routes: sub-routes, then the deep stream routes. */
const dispatchScanRoutes = (
  progress: UiProgressHandler,
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  segments: readonly string[],
  scanId: string,
  subroute: string | undefined,
): Promise<void> => {
  if (
    segments.length === API_SCAN_SUBROUTE_SEGMENTS &&
    subroute !== undefined
  ) {
    return dispatchScanSubRoute(progress, ctx, req, res, url, scanId, subroute);
  }
  return dispatchStreamRoute(ctx, req, res, segments).then((handled) => {
    if (!handled) throw new UiApiError("not-found", "not found");
  });
};

/** Collection and detail routes: queue, collections, then one scan.
 * Returns true when a handler ran. */
const dispatchHeadRoutes = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  segments: readonly string[],
  resource: string | undefined,
  scanId: string | undefined,
): Promise<boolean> => {
  if (resource === "queue") {
    await dispatchQueueRoute(ctx, req, res, segments);
    return true;
  }
  if (
    segments.length === API_COLLECTION_SEGMENTS &&
    (await dispatchCollectionResource(ctx, req, res, url, resource))
  ) {
    return true;
  }
  if (
    segments.length === API_SCAN_SEGMENTS &&
    resource === "scans" &&
    scanId !== undefined
  ) {
    assertGet(req);
    scanDetail(ctx, res, scanId);
    return true;
  }
  return false;
};

const dispatchApi = async (
  progress: UiProgressHandler,
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> => {
  const segments = apiSegments(url);
  const [, resource, scanId, subroute] = segments;
  if (
    await dispatchHeadRoutes(ctx, req, res, url, segments, resource, scanId)
  ) {
    return;
  }
  if (resource !== "scans" || scanId === undefined) {
    throw new UiApiError("not-found", "not found");
  }
  await dispatchScanRoutes(
    progress,
    ctx,
    req,
    res,
    url,
    segments,
    scanId,
    subroute,
  );
};

const dispatchCollectionResource = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  resource: string | undefined,
): Promise<boolean> => {
  if (resource === "fs") {
    assertGet(req);
    if (!ctx.contextEnabled) {
      throw new UiApiError("auth-required", "folder browsing needs a token");
    }
    sendJson(res, HTTP_OK, await listUiDirectories(url, ctx.homeDir));
    return true;
  }
  if (resource === "health") {
    assertGet(req);
    sendJson(res, HTTP_OK, {
      ok: true,
      context: ctx.contextEnabled,
    } satisfies ApiHealth);
    return true;
  }
  if (resource === "streams") {
    assertGet(req);
    await streamOptions(ctx, res, url);
    return true;
  }
  if (resource === "scans") {
    await dispatchScansCollection(ctx, req, res, url);
    return true;
  }
  return false;
};

export const dispatchUiApi = (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  progress: UiProgressHandler,
): Promise<void> => dispatchApi(progress, ctx, req, res, url);
