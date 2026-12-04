/** Folder-browser and scan-queue wire guards (`GET /api/fs`,
 * `GET /api/queue`, `GET /api/queue/:ticketId`, `POST /scans` 201/202).
 * Split from api-guards.ts so the route-guard file stays in lint budget. */

import { ensure } from "./api-context-guards.js";
import {
  isArrayOf,
  isBoolean,
  isNumber,
  isRecord,
  isString,
} from "./api-predicates.js";
import type { CreateScanResult, ScanCreated } from "./dashboard-api.js";
import type {
  FsEntry,
  FsListing,
  QueueActive,
  QueueItem,
  QueueSnapshot,
  QueueTicket,
} from "./types.js";

/** Exact wire keys: the fs listing must never smuggle file metadata
 * (sizes, times, modes) past the guard into the model. */
const hasOnly = (
  v: Record<string, unknown>,
  keys: readonly string[],
): boolean => Object.keys(v).every((key) => keys.includes(key));

const isFsEntry = (v: unknown): v is FsEntry =>
  isRecord(v) &&
  hasOnly(v, ["name", "path", "isGit"]) &&
  isString(v.name) &&
  isString(v.path) &&
  isBoolean(v.isGit);

const isFsListing = (v: unknown): v is FsListing =>
  isRecord(v) &&
  isString(v.path) &&
  (v.parent === null || isString(v.parent)) &&
  isArrayOf(v.entries, isFsEntry) &&
  (v.truncated === undefined || v.truncated === true);

const isQueueItem = (v: unknown): v is QueueItem =>
  isRecord(v) &&
  hasOnly(v, ["ticketId", "targetDir", "repoName", "position", "enqueuedAt"]) &&
  isString(v.ticketId) &&
  isString(v.targetDir) &&
  isString(v.repoName) &&
  isNumber(v.position) &&
  isNumber(v.enqueuedAt);

const isQueueActive = (v: unknown): v is QueueActive =>
  isRecord(v) &&
  hasOnly(v, ["scanId", "targetDir", "repoName"]) &&
  isString(v.scanId) &&
  isString(v.targetDir) &&
  isString(v.repoName);

const isQueueSnapshot = (v: unknown): v is QueueSnapshot =>
  isRecord(v) &&
  isArrayOf(v.items, isQueueItem) &&
  (v.active === null || isQueueActive(v.active));

const isTicketError = (
  v: unknown,
): v is Extract<QueueTicket, { state: "failed" }>["error"] =>
  isRecord(v) &&
  hasOnly(v, ["code", "message"]) &&
  isString(v.code) &&
  isString(v.message);

const isQueueTicket = (v: unknown): v is QueueTicket => {
  if (!isRecord(v) || !isString(v.state)) {
    return false;
  }
  switch (v.state) {
    case "queued":
      return hasOnly(v, ["state", "position"]) && isNumber(v.position);
    case "started":
      return hasOnly(v, ["state", "scanId"]) && isString(v.scanId);
    case "cancelled":
      return hasOnly(v, ["state"]);
    case "failed":
      return hasOnly(v, ["state", "error"]) && isTicketError(v.error);
    default:
      return false;
  }
};

const isScanCreated = (v: unknown): v is ScanCreated =>
  isRecord(v) && hasOnly(v, ["id"]) && isString(v.id);

const isQueuedScan = (v: unknown): v is CreateScanResult =>
  isRecord(v) &&
  hasOnly(v, ["ticketId", "queued", "position"]) &&
  isString(v.ticketId) &&
  v.queued === true &&
  isNumber(v.position);

const isCreateScanResult = (v: unknown): v is CreateScanResult =>
  isScanCreated(v) || isQueuedScan(v);

export const asFsListing = (body: unknown): FsListing =>
  ensure(body, isFsListing, "GET /fs");

export const asQueue = (body: unknown): QueueSnapshot =>
  ensure(body, isQueueSnapshot, "GET /queue");

export const asQueueTicket = (body: unknown): QueueTicket =>
  ensure(body, isQueueTicket, "GET /queue/:ticketId");

export const asCreateScanResult = (body: unknown): CreateScanResult =>
  ensure(body, isCreateScanResult, "POST /scans");

export const asQueueCancel = (body: unknown): void => {
  ensure(body, isRecord, "POST /queue/:ticketId/cancel");
};
