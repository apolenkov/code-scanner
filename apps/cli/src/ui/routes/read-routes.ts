// Read-only API handlers. Kept separate from mutations so route dispatch
// stays small and the read DTO adapter remains testable on its own.

import type { ServerResponse } from "node:http";

import { scanContext } from "../context/context.js";
import { defaultStreamOptions } from "../contract/dto.js";
import { readPlanned } from "../read/planned.js";
import {
  buildScanDetail,
  filterApiFiles,
  filterApiFindings,
  selectedOssTools,
  toApiFileRow,
  toApiScanSummary,
} from "../read/read.js";
import { fileWithCoverage } from "../read/read-tools.js";
import {
  parseFilesQuery,
  parseFindingsQuery,
  parseScanListQuery,
  UiApiError,
} from "../requests/api.js";
import { sendUiJson } from "../session/security.js";
import type { RouteExchange, UiProgressHandler, UiRouteContext } from "./routes.js";

const HTTP_OK = 200;

const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  res.setHeader("cache-control", "no-store");
  sendUiJson(res, status, body);
};

const requireScan = (ctx: UiRouteContext, scanId: string) => {
  const record = ctx.store.getScan(scanId);
  if (record === undefined) {
    throw new UiApiError("not-found", "scan not found");
  }
  return record;
};

export const listScans = (ctx: UiRouteContext, res: ServerResponse, url: URL): void => {
  const page = ctx.store.listScans(parseScanListQuery(url));
  sendJson(res, HTTP_OK, {
    scans: page.items.map((record) => {
      const card = ctx.store.scanCard(record, ctx.runManager);
      return { ...toApiScanSummary(record, card.counts, card), outcome: card.outcome };
    }),
    total: page.total,
  });
};

export const scanDetail = (ctx: UiRouteContext, res: ServerResponse, scanId: string): void => {
  const record = requireScan(ctx, scanId);
  sendJson(res, HTTP_OK, buildScanDetail(ctx.store, ctx.runManager, record));
};

const scanFindings = (exchange: RouteExchange, scanId: string): void => {
  const { ctx, res, url } = exchange;
  const query = parseFindingsQuery(url);
  requireScan(ctx, scanId);
  const filtered = filterApiFindings(ctx.store.consolidatedFindings(scanId), query);
  sendJson(res, HTTP_OK, {
    items: filtered.slice(query.offset, query.offset + query.limit),
    total: filtered.length,
  });
};

/** @testOnly File-catalogue unit contour. */
export const scanFiles = (
  exchange: Pick<RouteExchange, "ctx" | "res" | "url">,
  scanId: string,
): void => {
  const { ctx, res, url } = exchange;
  const query = parseFilesQuery(url);
  requireScan(ctx, scanId);
  const tools = selectedOssTools(ctx.store, scanId);
  const rows = ctx.store.consolidatedFiles(scanId);
  const filtered = filterApiFiles(
    query.verdict === undefined ? rows : rows.map((row) => fileWithCoverage(row, tools(row))),
    query,
  );
  const page = filtered.slice(query.offset, query.offset + query.limit);
  const items = page.map((row) => toApiFileRow(row, tools));
  sendJson(res, HTTP_OK, {
    items,
    total: filtered.length,
  });
};

const scanDrift = async (
  ctx: UiRouteContext,
  res: ServerResponse,
  scanId: string,
): Promise<void> => {
  const record = requireScan(ctx, scanId);
  if (ctx.driftProbe === undefined) {
    throw new UiApiError("drift-unavailable", "worktree drift probe is not wired");
  }
  sendJson(res, HTTP_OK, await ctx.driftProbe(record));
};

export const streamOptions = async ({ ctx, res, url }: RouteExchange): Promise<void> => {
  if (url.searchParams.get("check") !== "1" || ctx.streamCheck === undefined) {
    sendJson(res, HTTP_OK, { options: defaultStreamOptions() });
    return;
  }
  if (url.searchParams.get("fresh") === "1") ctx.streamCheck.clear();
  const probed = await ctx.streamCheck.check();
  sendJson(res, HTTP_OK, probed);
};

export interface SubRouteInput {
  readonly exchange: RouteExchange;
  readonly progress: UiProgressHandler;
  readonly scanId: string;
  readonly sub: string;
}

const staticSubRoute = (input: SubRouteInput): boolean => {
  const { exchange, scanId, sub } = input;
  const { ctx, res } = exchange;
  if (sub === "planned") {
    sendJson(res, HTTP_OK, readPlanned(ctx.store, scanId));
    return true;
  }
  if (sub === "findings") {
    scanFindings(exchange, scanId);
    return true;
  }
  if (sub === "files") {
    scanFiles(exchange, scanId);
    return true;
  }
  return false;
};

const asyncSubRoute = (input: SubRouteInput): Promise<boolean> => {
  const { exchange, progress, scanId, sub } = input;
  const { ctx, req, res, url } = exchange;
  if (sub === "context") {
    return scanContext({ ctx, req, res, url, scanId }).then(() => true);
  }
  if (sub === "drift") {
    return scanDrift(ctx, res, scanId).then(() => true);
  }
  if (sub === "progress") {
    progress(ctx, res, scanId);
    return Promise.resolve(true);
  }
  return Promise.resolve(false);
};

const subRouteOf = (input: SubRouteInput): Promise<boolean> => {
  if (staticSubRoute(input)) return Promise.resolve(true);
  return asyncSubRoute(input);
};

export const dispatchGetSubRoute = (input: SubRouteInput): Promise<boolean> => subRouteOf(input);
