// Request validation for `code-scanner ui`.
// Canonical wire types live in dto.ts; node:http routing lives in
// routes.ts and the server lifecycle lives in server.ts.

import { isAbsolute } from "node:path";

import type { DetectorId, FindingKind, Severity, Verdict } from "@codescan/core";
import {
  FINDING_KINDS,
  REMOVED_STREAM_ID,
  REMOVED_STREAM_MESSAGE,
  SEVERITIES,
  VERDICTS,
} from "@codescan/core";
import { HISTORY_SCAN_STATUSES } from "@codescan/history";

import { defineErrorType } from "../../args/error-type.js";
import type {
  AddStreamRequest,
  ExportReportRequest,
  OssTool,
  StartScanRequest,
  UiScanListQuery,
} from "../cache-warning/dto.js";
import { OSS_TOOLS } from "../cache-warning/dto.js";
import { statusForCode } from "./api-status.js";

// ── Errors ──

/** Api-layer error — `code` follows the frozen surface, `message` is
 * authored-safe (names fields/ids, never paths or values). The
 * RunManager throws this type; server.ts maps it to the JSON envelope. */
export interface UiApiError extends Error {
  readonly name: "UiApiError";
  readonly code: string;
  readonly status: number;
  readonly details: unknown;
}

export const UiApiError = defineErrorType<
  [code: string, message: string, details?: unknown],
  UiApiError
>("UiApiError", ([code, message, details], make) =>
  Object.assign(make(message), {
    code,
    status: statusForCode(code),
    details,
  }),
);

export const isUiApiError = (error: unknown): error is UiApiError => error instanceof UiApiError;

// ── Query/body validators ──

const SCAN_LIMIT_MAX = 100;
const SCAN_LIMIT_DEFAULT = 50;
const ROW_LIMIT_MAX = 20_000;
const STREAM_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

const invalid = (message: string, details?: unknown): never => {
  throw new UiApiError("invalid-request", message, details);
};

interface IntParamBounds {
  readonly min: number;
  readonly max: number;
  readonly fallback: number;
}

const intParam = (url: URL, name: string, bounds: IntParamBounds): number => {
  const raw = url.searchParams.get(name);
  if (raw === null) {
    return bounds.fallback;
  }
  const message = `"${name}" must be an integer in ${String(bounds.min)}..${String(bounds.max)}`;
  // Number() also accepts "0x10", "1e3" and " " — an integer query param
  // must be plain decimal digits.
  if (!/^-?\d+$/.test(raw)) {
    invalid(message, { field: name });
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < bounds.min || value > bounds.max) {
    invalid(message, { field: name });
  }
  return value;
};

const optParam = (url: URL, name: string): string | undefined => {
  const value = url.searchParams.get(name);
  return value === null || value === "" ? undefined : value;
};

const enumParam = <T extends string>(
  url: URL,
  name: string,
  allowed: readonly T[],
): T | undefined => {
  const value = optParam(url, name);
  if (value === undefined) {
    return undefined;
  }
  const hit = allowed.find((candidate) => candidate === value);
  return hit ?? invalid(`"${name}" must be one of ${allowed.join(",")}`);
};

const offsetParam = (url: URL): number =>
  intParam(url, "offset", { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 });

const withOpt = <K extends string, V>(
  key: K,
  value: V | undefined,
): Readonly<Partial<Record<K, V>>> =>
  (value === undefined ? {} : { [key]: value }) as Partial<Record<K, V>>;

export const parseScanListQuery = (url: URL): UiScanListQuery => ({
  limit: intParam(url, "limit", { min: 1, max: SCAN_LIMIT_MAX, fallback: SCAN_LIMIT_DEFAULT }),
  offset: offsetParam(url),
  ...withOpt("repo", optParam(url, "repo")),
  ...withOpt("status", enumParam(url, "status", HISTORY_SCAN_STATUSES)),
});

export interface FindingsQuery {
  readonly kind?: FindingKind;
  readonly detector?: string;
  readonly severity?: Severity;
  readonly q?: string;
  readonly limit: number;
  readonly offset: number;
}

export const parseFindingsQuery = (url: URL): FindingsQuery => ({
  ...withOpt("kind", enumParam(url, "kind", FINDING_KINDS)),
  ...withOpt("detector", optParam(url, "detector")),
  ...withOpt("severity", enumParam(url, "severity", SEVERITIES)),
  ...withOpt("q", optParam(url, "q")),
  limit: intParam(url, "limit", { min: 1, max: ROW_LIMIT_MAX, fallback: ROW_LIMIT_MAX }),
  offset: offsetParam(url),
});

export interface FilesQuery {
  readonly verdict?: Verdict;
  readonly directory?: string;
  readonly limit: number;
  readonly offset: number;
}

export const parseFilesQuery = (url: URL): FilesQuery => ({
  ...withOpt("verdict", enumParam(url, "verdict", VERDICTS)),
  ...withOpt("directory", optParam(url, "directory")),
  limit: intParam(url, "limit", { min: 1, max: ROW_LIMIT_MAX, fallback: ROW_LIMIT_MAX }),
  offset: offsetParam(url),
});

const asRecord = (body: unknown): Record<string, unknown> =>
  typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : invalid("body must be a JSON object");

const requiredString = (r: Record<string, unknown>, name: string): string => {
  const value = optString(r, name);
  return value ?? invalid(`"${name}" is required`);
};

const optString = (r: Record<string, unknown>, name: string): string | undefined => {
  const value = r[name];
  if (value === undefined) {
    return undefined;
  }
  return typeof value === "string" && value.trim() !== ""
    ? value
    : invalid(`"${name}" must be a non-empty string`);
};

const optBool = (r: Record<string, unknown>, name: string): boolean | undefined => {
  const value = r[name];
  if (value === undefined) {
    return undefined;
  }
  return typeof value === "boolean" ? value : invalid(`"${name}" must be a boolean`);
};

const isStreamId = (value: unknown): value is DetectorId =>
  typeof value === "string" && STREAM_ID_PATTERN.test(value);

const selectableStreamId = (value: unknown): value is DetectorId =>
  value === REMOVED_STREAM_ID ? invalid(REMOVED_STREAM_MESSAGE) : isStreamId(value);

const streamsField = (value: unknown): readonly DetectorId[] =>
  Array.isArray(value) && value.length > 0 && value.every(selectableStreamId)
    ? value
    : invalid('"streams" must be a non-empty array of stream ids');

const ossToolsField = (value: unknown): readonly OssTool[] | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (Array.isArray(value) && value.length === 0) {
    throw new UiApiError("empty-oss-tools", '"ossTools" must list at least one tool or be omitted');
  }
  if (!Array.isArray(value)) {
    invalid('"ossTools" must be an array');
  }
  const tools = (value as readonly unknown[]).map(
    (tool) =>
      OSS_TOOLS.find((known) => known === tool) ??
      invalid(`"ossTools" member must be one of ${OSS_TOOLS.join(",")}`),
  );
  return tools;
};

const removedFieldsIssue = (r: Record<string, unknown>): void => {
  if (Object.hasOwn(r, "judge")) {
    invalid('"judge" is no longer supported; start a new scan without it');
  }
  const removed = ["piMode", "piTriageThreshold"].find((key) => Object.hasOwn(r, key));
  if (removed !== undefined) {
    invalid(`"${removed}" was removed (ADR 0009): Pi runs in full mode only`);
  }
};

const deadlineField = (r: Record<string, unknown>): string | undefined => {
  const deadlineAt = optString(r, "deadlineAt");
  if (deadlineAt !== undefined && Number.isNaN(Date.parse(deadlineAt))) {
    invalid('"deadlineAt" must be an ISO timestamp');
  }
  return deadlineAt;
};

const targetField = (r: Record<string, unknown>): string => {
  const targetDir = requiredString(r, "targetDir");
  if (!isAbsolute(targetDir)) {
    invalid('"targetDir" must be an absolute path');
  }
  return targetDir;
};

export const parseStartScanRequest = (body: unknown): StartScanRequest => {
  const r = asRecord(body);
  removedFieldsIssue(r);
  const targetDir = targetField(r);
  const deadlineAt = deadlineField(r);
  return {
    targetDir,
    streams: streamsField(r.streams),
    ...withOpt("ossTools", ossToolsField(r.ossTools)),
    ...withOpt("deadlineAt", deadlineAt),
    ...withOpt("resumeFrom", optString(r, "resumeFrom")),
    ...withOpt("acknowledgeDrift", optBool(r, "acknowledgeDrift")),
    ...withOpt("reveal", optBool(r, "reveal")),
  };
};

const streamIdField = (value: unknown, name: string): DetectorId =>
  selectableStreamId(value) ? value : invalid(`"${name}" must be a stream id`);

export const parseAddStreamRequest = (body: unknown): AddStreamRequest => {
  const r = asRecord(body);
  return {
    detectorId: streamIdField(r.detectorId, "detectorId"),
    ...withOpt("ossTools", ossToolsField(r.ossTools)),
    ...withOpt("acknowledgeDrift", optBool(r, "acknowledgeDrift")),
  };
};

export const parseExportRequest = (body: unknown): ExportReportRequest => ({
  ...withOpt("outDir", optString(asRecord(body), "outDir")),
});
