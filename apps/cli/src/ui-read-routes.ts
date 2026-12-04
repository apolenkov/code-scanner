// Read-only API handlers. Kept separate from mutations so route dispatch
// stays small and the read DTO adapter remains testable on its own.

import type { IncomingMessage, ServerResponse } from "node:http";

import {
  parseFilesQuery,
  parseFindingsQuery,
  parseScanListQuery,
  UiApiError,
} from "./ui-api.js";
import { scanContext } from "./ui-context.js";
import { defaultStreamOptions } from "./ui-dto.js";
import { readPlanned } from "./ui-planned.js";
import {
  buildScanDetail,
  filterApiFiles,
  filterApiFindings,
  scanInterrupted,
  selectedOssTools,
  toApiFileRow,
  toApiScanSummary,
} from "./ui-read.js";
import type { UiRouteContext } from "./ui-routes.js";
import type { UiProgressHandler } from "./ui-routes.js";
import { sendUiJson } from "./ui-security.js";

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

export const listScans = (
  ctx: UiRouteContext,
  res: ServerResponse,
  url: URL,
): void => {
  const page = ctx.store.listScans(parseScanListQuery(url));
  sendJson(res, HTTP_OK, {
    scans: page.items.map((record) => {
      const card = ctx.store.scanCard(record);
      return toApiScanSummary(
        record,
        card.counts,
        scanInterrupted(ctx.store, record),
        card.coverage,
      );
    }),
    total: page.total,
  });
};

export const scanDetail = (
  ctx: UiRouteContext,
  res: ServerResponse,
  scanId: string,
): void => {
  const record = requireScan(ctx, scanId);
  sendJson(res, HTTP_OK, buildScanDetail(ctx.store, ctx.runManager, record));
};

const scanFindings = (
  ctx: UiRouteContext,
  res: ServerResponse,
  url: URL,
  scanId: string,
): void => {
  const query = parseFindingsQuery(url);
  requireScan(ctx, scanId);
  const filtered = filterApiFindings(
    ctx.store.consolidatedFindings(scanId),
    query,
  );
  sendJson(res, HTTP_OK, {
    items: filtered.slice(query.offset, query.offset + query.limit),
    total: filtered.length,
  });
};

/** @testOnly File-catalogue unit contour. */
export const scanFiles = (
  ctx: UiRouteContext,
  res: ServerResponse,
  url: URL,
  scanId: string,
): void => {
  const query = parseFilesQuery(url);
  requireScan(ctx, scanId);
  const filtered = filterApiFiles(ctx.store.consolidatedFiles(scanId), query);
  const page = filtered.slice(query.offset, query.offset + query.limit);
  const tools = selectedOssTools(ctx.store, scanId);
  const items = page.map((row) =>
    tools === undefined ? toApiFileRow(row) : toApiFileRow(row, tools),
  );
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
    throw new UiApiError(
      "drift-unavailable",
      "worktree drift probe is not wired",
    );
  }
  sendJson(res, HTTP_OK, await ctx.driftProbe(record));
};

export const streamOptions = async (
  ctx: UiRouteContext,
  res: ServerResponse,
  url: URL,
): Promise<void> => {
  if (url.searchParams.get("check") !== "1" || ctx.streamCheck === undefined) {
    sendJson(res, HTTP_OK, { options: defaultStreamOptions() });
    return;
  }
  if (url.searchParams.get("fresh") === "1") ctx.streamCheck.clear();
  const probed = await ctx.streamCheck.check();
  sendJson(res, HTTP_OK, probed);
};

export const dispatchGetSubRoute = async (
  progress: UiProgressHandler,
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  scanId: string,
  sub: string,
): Promise<boolean> => {
  switch (sub) {
    case "planned":
      sendJson(res, HTTP_OK, readPlanned(ctx.store, scanId));
      return true;
    case "findings":
      scanFindings(ctx, res, url, scanId);
      return true;
    case "files":
      scanFiles(ctx, res, url, scanId);
      return true;
    case "context":
      await scanContext(ctx, req, res, url, scanId);
      return true;
    case "drift":
      await scanDrift(ctx, res, scanId);
      return true;
    case "progress":
      progress(ctx, res, scanId);
      return true;
    default:
      return false;
  }
};
