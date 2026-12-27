// Write API handlers (mutations). Read handlers live in read-routes.ts;
// route dispatch stays in routes.ts.

import type { ServerResponse } from "node:http";

import type { DetectorId } from "@codescan/core";

import { ReportExportError } from "../export/export-db.js";
import { requireScan } from "../gates/gate-ops.js";
import {
  parseAddStreamRequest,
  parseExportRequest,
  parseStartScanRequest,
  UiApiError,
} from "../requests/api.js";
import type { RunManager } from "../run-manager/run-operations.js";
import { sendUiJson } from "../session/security.js";
import type { SubRouteInput } from "./read-routes.js";
import { dispatchGetSubRoute } from "./read-routes.js";
import type { RouteExchange } from "./routes.js";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_ACCEPTED = 202;
const HTTP_POST = "POST";
const METHOD_NOT_ALLOWED_CODE = "method-not-allowed";
const METHOD_NOT_ALLOWED_MESSAGE = "method not allowed";

const requireManager = (ctx: RouteExchange["ctx"]): RunManager => {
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

export const startScan = async ({ ctx, req, res }: RouteExchange): Promise<void> => {
  const manager = requireManager(ctx);
  const body = parseStartScanRequest(await ctx.readJsonBody(req));
  const result = await (manager.queue?.submit(body) ?? manager.start(body));
  sendJson(res, "queued" in result ? HTTP_ACCEPTED : HTTP_CREATED, result);
};

const stopScan = async (exchange: RouteExchange, scanId: string): Promise<void> => {
  const { ctx, req, res } = exchange;
  requireScan(ctx.store, scanId);
  const manager = requireManager(ctx);
  await ctx.readJsonBody(req);
  await manager.stop(scanId);
  sendJson(res, HTTP_ACCEPTED, { status: "stopping" });
};

const addStream = async (exchange: RouteExchange, scanId: string): Promise<void> => {
  const { ctx, req, res } = exchange;
  requireScan(ctx.store, scanId);
  const manager = requireManager(ctx);
  const body = parseAddStreamRequest(await ctx.readJsonBody(req));
  const { jobId } = await manager.addStream(scanId, body);
  sendJson(res, HTTP_ACCEPTED, { jobId });
};

const exportReport = async (exchange: RouteExchange, scanId: string): Promise<void> => {
  const { ctx, req, res } = exchange;
  requireScan(ctx.store, scanId);
  const manager = requireManager(ctx);
  const { outDir } = parseExportRequest(await ctx.readJsonBody(req));
  try {
    const result = await manager.exportReport(scanId, outDir);
    sendJson(res, HTTP_CREATED, result);
  } catch (error) {
    if (error instanceof ReportExportError) throw new UiApiError(error.code, error.message);
    throw error;
  }
};

interface StreamRouteInput {
  readonly exchange: RouteExchange;
  readonly scanId: string;
  readonly stream: DetectorId;
}

/** POST /api/scans/:id/streams/:stream/skip — interrupts one stream of
 * a running scan; the rest run to completion. */
const skipStream = async ({ exchange, scanId, stream }: StreamRouteInput): Promise<void> => {
  const { ctx, req, res } = exchange;
  requireScan(ctx.store, scanId);
  const manager = requireManager(ctx);
  await ctx.readJsonBody(req);
  const result = await manager.skipStream(scanId, stream);
  sendJson(res, HTTP_OK, result);
};

/** POST /api/scans/:id/streams/:stream/retry — re-runs one stream's
 * tails on a completed/failed scan; also clears its skipped flag. The
 * path stream wins over the body's `detectorId`. */
const retryStream = async ({ exchange, scanId, stream }: StreamRouteInput): Promise<void> => {
  const { ctx, req, res } = exchange;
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
const finishSkipped = async (exchange: RouteExchange, scanId: string): Promise<void> => {
  const { ctx, req, res } = exchange;
  requireScan(ctx.store, scanId);
  const manager = requireManager(ctx);
  await ctx.readJsonBody(req);
  const { jobId } = await manager.finishSkipped(scanId);
  sendJson(res, HTTP_ACCEPTED, { jobId });
};

/** POST sub-route dispatch — true when a mutation handler ran. */
const dispatchPostSubRoute = async (
  exchange: RouteExchange,
  scanId: string,
  sub: string,
): Promise<boolean> => {
  if (sub === "stop") {
    await stopScan(exchange, scanId);
    return true;
  }
  if (sub === "streams") {
    await addStream(exchange, scanId);
    return true;
  }
  if (sub === "report") {
    await exportReport(exchange, scanId);
    return true;
  }
  if (sub === "finish-skipped") {
    await finishSkipped(exchange, scanId);
    return true;
  }
  return false;
};

// Sub-route dispatch receives the scan id positionally — no hidden state.
export const dispatchScanSubRoute = async (input: SubRouteInput): Promise<void> => {
  const { exchange, progress, scanId, sub } = input;
  const dispatchByMethod = async (): Promise<boolean> => {
    if (exchange.req.method === "GET") {
      return dispatchGetSubRoute({ exchange, progress, scanId, sub });
    }
    if (exchange.req.method === HTTP_POST) {
      return dispatchPostSubRoute(exchange, scanId, sub);
    }
    return false;
  };
  const handled = await dispatchByMethod();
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

const streamSegments = (segments: readonly string[]) => {
  const [, scans, scanId, streams, stream, action] = segments;
  if (
    segments.length !== API_STREAM_ROUTE_SEGMENTS ||
    scans !== "scans" ||
    streams !== "streams" ||
    scanId === undefined ||
    stream === undefined ||
    action === undefined
  ) {
    return undefined;
  }
  return { scanId, stream, action };
};

/** POST /api/scans/:id/streams/:stream/{skip,retry}. Unknown actions
 * are not found; known actions with another method are not allowed. */
export const dispatchStreamRoute = async (
  exchange: RouteExchange,
  segments: readonly string[],
): Promise<boolean> => {
  const route = streamSegments(segments);
  if (route === undefined) {
    return false;
  }
  if (!STREAM_ACTIONS.has(route.action)) {
    throw new UiApiError("not-found", "not found");
  }
  if (exchange.req.method !== HTTP_POST) {
    throw new UiApiError(METHOD_NOT_ALLOWED_CODE, METHOD_NOT_ALLOWED_MESSAGE);
  }
  const streamId = parseStreamSegment(route.stream);
  if (route.action === "skip") {
    await skipStream({ exchange, scanId: route.scanId, stream: streamId });
    return true;
  }
  await retryStream({ exchange, scanId: route.scanId, stream: streamId });
  return true;
};
