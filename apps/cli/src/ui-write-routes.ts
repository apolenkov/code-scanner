// Write API handlers (mutations). Read handlers live in ui-read-routes.ts;
// route dispatch stays in ui-routes.ts.

import type { IncomingMessage, ServerResponse } from "node:http";

import type { DetectorId } from "@codescan/core";

import {
  parseAddStreamRequest,
  parseExportRequest,
  parseStartScanRequest,
  UiApiError,
} from "./ui-api.js";
import { requireScan } from "./ui-gate-ops.js";
import { dispatchGetSubRoute } from "./ui-read-routes.js";
import type { UiRouteContext } from "./ui-routes.js";
import type { UiProgressHandler } from "./ui-routes.js";
import type { RunManager } from "./ui-run-operations.js";
import { sendUiJson } from "./ui-security.js";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_ACCEPTED = 202;
const HTTP_GET = "GET";
const HTTP_POST = "POST";
const METHOD_NOT_ALLOWED_CODE = "method-not-allowed";
const METHOD_NOT_ALLOWED_MESSAGE = "method not allowed";

const requireManager = (ctx: UiRouteContext): RunManager => {
  if (ctx.runManager === undefined) {
    throw new UiApiError(
      "run-manager-unavailable",
      "the run manager is not wired — live operations are disabled",
    );
  }
  return ctx.runManager;
};

const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  res.setHeader("cache-control", "no-store");
  sendUiJson(res, status, body);
};

export const startScan = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> => {
  const manager = requireManager(ctx);
  const body = parseStartScanRequest(await ctx.readJsonBody(req));
  const result = await (manager.queue?.submit(body) ?? manager.start(body));
  sendJson(res, "queued" in result ? HTTP_ACCEPTED : HTTP_CREATED, result);
};

const stopScan = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  scanId: string,
): Promise<void> => {
  requireScan(ctx.store, scanId);
  const manager = requireManager(ctx);
  await ctx.readJsonBody(req);
  await manager.stop(scanId);
  sendJson(res, HTTP_ACCEPTED, { status: "stopping" });
};

const addStream = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  scanId: string,
): Promise<void> => {
  requireScan(ctx.store, scanId);
  const manager = requireManager(ctx);
  const body = parseAddStreamRequest(await ctx.readJsonBody(req));
  const { jobId } = await manager.addStream(scanId, body);
  sendJson(res, HTTP_ACCEPTED, { jobId });
};

const exportReport = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  scanId: string,
): Promise<void> => {
  requireScan(ctx.store, scanId);
  const manager = requireManager(ctx);
  const { outDir } = parseExportRequest(await ctx.readJsonBody(req));
  const result = await manager.exportReport(scanId, outDir);
  sendJson(res, HTTP_CREATED, result);
};

/** POST /api/scans/:id/streams/:stream/skip — interrupts one stream of
 * a running scan; the rest run to completion. */
const skipStream = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  scanId: string,
  stream: DetectorId,
): Promise<void> => {
  requireScan(ctx.store, scanId);
  const manager = requireManager(ctx);
  await ctx.readJsonBody(req);
  const result = await manager.skipStream(scanId, stream);
  sendJson(res, HTTP_OK, result);
};

/** POST /api/scans/:id/streams/:stream/retry — re-runs one stream's
 * tails on a completed/failed scan; also clears its skipped flag. The
 * path stream wins over the body's `detectorId`. */
const retryStream = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  scanId: string,
  stream: DetectorId,
): Promise<void> => {
  requireScan(ctx.store, scanId);
  const manager = requireManager(ctx);
  const raw = await ctx.readJsonBody(req);
  const parsed = parseAddStreamRequest({
    ...(typeof raw === "object" && raw !== null ? raw : {}),
    detectorId: stream,
  });
  const body =
    parsed.acknowledgeDrift === undefined
      ? { detectorId: parsed.detectorId }
      : {
          detectorId: parsed.detectorId,
          acknowledgeDrift: parsed.acknowledgeDrift,
        };
  const { jobId } = await manager.retryStream(scanId, body);
  sendJson(res, HTTP_ACCEPTED, { jobId });
};

/** POST /api/scans/:id/finish-skipped — re-runs every skipped stream,
 * one job at a time; answers the first job id. */
const finishSkipped = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  scanId: string,
): Promise<void> => {
  requireScan(ctx.store, scanId);
  const manager = requireManager(ctx);
  await ctx.readJsonBody(req);
  const { jobId } = await manager.finishSkipped(scanId);
  sendJson(res, HTTP_ACCEPTED, { jobId });
};

/** POST sub-route dispatch — true when a mutation handler ran. */
const dispatchPostSubRoute = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  scanId: string,
  sub: string,
): Promise<boolean> => {
  switch (sub) {
    case "stop":
      await stopScan(ctx, req, res, scanId);
      return true;
    case "streams":
      await addStream(ctx, req, res, scanId);
      return true;
    case "report":
      await exportReport(ctx, req, res, scanId);
      return true;
    case "finish-skipped":
      await finishSkipped(ctx, req, res, scanId);
      return true;
    default:
      return false;
  }
};

// Sub-route dispatch receives the scan id positionally — no hidden state.
export const dispatchScanSubRoute = async (
  progress: UiProgressHandler,
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  scanId: string,
  sub: string,
): Promise<void> => {
  const handled =
    req.method === HTTP_GET
      ? await dispatchGetSubRoute(progress, ctx, req, res, url, scanId, sub)
      : req.method === HTTP_POST
        ? await dispatchPostSubRoute(ctx, req, res, scanId, sub)
        : false;
  if (handled) {
    return;
  }
  // Known path, wrong method.
  if (SCAN_SUBROUTES.has(sub)) {
    throw new UiApiError(METHOD_NOT_ALLOWED_CODE, METHOD_NOT_ALLOWED_MESSAGE);
  }
  throw new UiApiError("not-found", "not found");
};

const SCAN_SUBROUTES = new Set([
  "planned",
  "findings",
  "files",
  "context",
  "drift",
  "progress",
  "stop",
  "streams",
  "report",
  "finish-skipped",
]);

const API_STREAM_ROUTE_SEGMENTS = 6;
const STREAM_ACTIONS = new Set(["skip", "retry"]);
const STREAM_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;

/** Stream path segment: token-shaped stream ids only (custom detector
 * ids share the shape); membership in the scan is the operation's
 * own 422. */
const parseStreamSegment = (segment: string): DetectorId => {
  if (!STREAM_SEGMENT_PATTERN.test(segment)) {
    throw new UiApiError("invalid-request", "malformed stream segment");
  }
  return segment;
};

/** POST /api/scans/:id/streams/:stream/{skip,retry}. Unknown actions
 * are not found; known actions with another method are not allowed. */
export const dispatchStreamRoute = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  segments: readonly string[],
): Promise<boolean> => {
  const scanId = segments[2];
  const stream = segments[4];
  const action = segments[5];
  if (
    segments.length !== API_STREAM_ROUTE_SEGMENTS ||
    segments[1] !== "scans" ||
    segments[3] !== "streams" ||
    scanId === undefined ||
    stream === undefined ||
    action === undefined
  ) {
    return false;
  }
  if (!STREAM_ACTIONS.has(action)) {
    throw new UiApiError("not-found", "not found");
  }
  if (req.method !== HTTP_POST) {
    throw new UiApiError(METHOD_NOT_ALLOWED_CODE, METHOD_NOT_ALLOWED_MESSAGE);
  }
  const streamId = parseStreamSegment(stream);
  if (action === "skip") {
    await skipStream(ctx, req, res, scanId, streamId);
    return true;
  }
  await retryStream(ctx, req, res, scanId, streamId);
  return true;
};
