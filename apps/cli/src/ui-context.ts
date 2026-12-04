// Finding-context endpoint (ADR 0018): serves file lines from the blob of
// the scan commit on explicit request, stores nothing. Every refusal is a
// JSON envelope with an authored-safe message (field names, never paths or
// file text); the shared Host/Origin/token gate already ran in ui-server.

import type { IncomingMessage, ServerResponse } from "node:http";

import { UiApiError } from "./ui-api.js";
import {
  checkManifestEntry,
  isRefusedBasename,
  readBlobText,
  resolveRepoRoot,
} from "./ui-context-source.js";
import type { ContextQuery } from "./ui-context-text.js";
import { cutWindow, splitContextLines } from "./ui-context-text.js";
import type { ApiContextResponse } from "./ui-dto.js";
import type { UiRouteContext } from "./ui-routes.js";
import { sendUiError, sendUiJson } from "./ui-security.js";

export type { ContextBlobReader } from "./ui-context-source.js";

const RATE_LIMIT_MAX = 30;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MS_PER_SECOND = 1000;
const MAX_RADIUS = 5;
const MAX_END_SPAN = 12;
const HEAD_SHA_PATTERN = /^[0-9a-f]{40,64}$/;
const INT_PATTERN = /^-?\d+$/;
const MUTATION_HEADER = "x-codescan-request";
const HTTP_OK = 200;
const HTTP_TOO_MANY = 429;
const HTTP_BUSY = 503;
const CODE_INVALID = "invalid-request";
const CODE_AUTH = "auth-required";
const CODE_FORBIDDEN = "forbidden";
const CODE_MISMATCH = "context-mismatch";
const CODE_REFUSED = "context-refused";
const CODE_LIMITED = "rate-limited";
const CODE_BUSY = "context-busy";
const HEADER_CACHE = "cache-control";
const HEADER_RETRY = "retry-after";
const NO_STORE = "no-store";

const rateWindow: number[] = [];
const flight = { active: false };

/** @testOnly Resets the process-wide rate window and flight flag. */
export const resetContextEndpointState = (): void => {
  rateWindow.length = 0;
  flight.active = false;
};

const checkRate = (now: number): number | undefined => {
  while (
    rateWindow[0] !== undefined &&
    rateWindow[0] <= now - RATE_LIMIT_WINDOW_MS
  ) {
    rateWindow.shift();
  }
  const head = rateWindow[0];
  if (rateWindow.length >= RATE_LIMIT_MAX && head !== undefined) {
    const wait = head + RATE_LIMIT_WINDOW_MS - now;
    return Math.max(1, Math.ceil(wait / MS_PER_SECOND));
  }
  rateWindow.push(now);
  return undefined;
};

const assertPath = (path: string): void => {
  const segments = path.split("/");
  const bad =
    path.length === 0 ||
    path.startsWith("/") ||
    path.includes("\0") ||
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    );
  if (bad) {
    throw new UiApiError(CODE_INVALID, '"path" is not a tracked path');
  }
};

const parseIntParam = (
  url: URL,
  name: string,
  min: number,
  max: number,
): number | undefined => {
  const raw = url.searchParams.get(name);
  if (raw === null) {
    return undefined;
  }
  const value = Number(raw);
  if (
    !INT_PATTERN.test(raw) ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new UiApiError(
      CODE_INVALID,
      `"${name}" must be an integer in ${String(min)}..${String(max)}`,
    );
  }
  return value;
};

const parseQuery = (url: URL): ContextQuery => {
  const path = url.searchParams.get("path");
  if (path === null || path === "") {
    throw new UiApiError(CODE_INVALID, '"path" is required');
  }
  assertPath(path);
  const line = parseIntParam(url, "line", 1, Number.MAX_SAFE_INTEGER);
  if (line === undefined) {
    throw new UiApiError(CODE_INVALID, '"line" is required');
  }
  const end = parseIntParam(url, "end", 1, Number.MAX_SAFE_INTEGER);
  const radius = parseIntParam(url, "radius", 0, MAX_RADIUS);
  if (end !== undefined && radius !== undefined) {
    throw new UiApiError(CODE_INVALID, '"end" and "radius" are exclusive');
  }
  if (end !== undefined && (end < line || end > line + MAX_END_SPAN)) {
    throw new UiApiError(
      CODE_INVALID,
      `"end" must be within ${String(MAX_END_SPAN)} lines past "line"`,
    );
  }
  return {
    path,
    line,
    ...(end === undefined ? {} : { end }),
    ...(radius === undefined ? {} : { radius }),
  };
};

const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  res.setHeader(HEADER_CACHE, NO_STORE);
  sendUiJson(res, status, body);
};

const sendLimited = (res: ServerResponse, retryAfter: number): void => {
  res.setHeader(HEADER_CACHE, NO_STORE);
  res.setHeader(HEADER_RETRY, String(retryAfter));
  sendUiError(res, HTTP_TOO_MANY, CODE_LIMITED, "too many context requests");
};

const sendBusy = (res: ServerResponse): void => {
  res.setHeader(HEADER_CACHE, NO_STORE);
  res.setHeader(HEADER_RETRY, "1");
  sendUiError(
    res,
    HTTP_BUSY,
    CODE_BUSY,
    "another context request is in flight",
  );
};

const resolveScan = (
  ctx: UiRouteContext,
  scanId: string,
): { readonly headSha: string; readonly targetDir: string } => {
  const record = ctx.store.getScan(scanId);
  if (record === undefined) {
    throw new UiApiError("not-found", "scan not found");
  }
  const headSha = record.headSha;
  if (headSha === undefined || !HEAD_SHA_PATTERN.test(headSha)) {
    throw new UiApiError("context-unavailable", "scan commit is unknown");
  }
  return { headSha, targetDir: record.targetDir };
};

const serveLines = async (
  ctx: UiRouteContext,
  res: ServerResponse,
  query: ContextQuery,
  headSha: string,
  targetDir: string,
  manifestSha: string | undefined,
): Promise<void> => {
  const base = query.path.slice(query.path.lastIndexOf("/") + 1);
  if (isRefusedBasename(base)) {
    throw new UiApiError(CODE_REFUSED, "this file type is never shown");
  }
  const repoRoot = await resolveRepoRoot(targetDir);
  const { text, fileSha } = await readBlobText(
    ctx,
    repoRoot,
    headSha,
    query.path,
  );
  if (manifestSha !== undefined && manifestSha !== fileSha) {
    throw new UiApiError(CODE_MISMATCH, "the file changed since the scan");
  }
  const lines = splitContextLines(text);
  const end = query.end ?? query.line;
  if (query.line > lines.length || end > lines.length) {
    throw new UiApiError(CODE_INVALID, '"line" is past the last line');
  }
  const body: ApiContextResponse = {
    hit: { start: query.line, end },
    hitLine: query.line,
    fileSha,
    lines: cutWindow(lines, query, query.radius),
  };
  sendJson(res, HTTP_OK, body);
};

/** GET /api/scans/:id/context — file lines from the scan-commit blob. */
export const scanContext = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  scanId: string,
): Promise<void> => {
  res.setHeader(HEADER_CACHE, NO_STORE);
  if (!ctx.contextEnabled) {
    throw new UiApiError(CODE_AUTH, "finding context needs authentication");
  }
  if (req.headers[MUTATION_HEADER] !== "1") {
    throw new UiApiError(CODE_FORBIDDEN, "context needs X-Codescan-Request: 1");
  }
  const { headSha, targetDir } = resolveScan(ctx, scanId);
  const query = parseQuery(url);
  // Manifest first (404 hides foreign paths), refusal after it.
  const manifestSha = checkManifestEntry(ctx, scanId, query.path);
  if (flight.active) {
    sendBusy(res);
    return;
  }
  const retryAfter = checkRate(ctx.now());
  if (retryAfter !== undefined) {
    sendLimited(res, retryAfter);
    return;
  }
  flight.active = true;
  try {
    await serveLines(ctx, res, query, headSha, targetDir, manifestSha);
  } finally {
    flight.active = false;
  }
};
