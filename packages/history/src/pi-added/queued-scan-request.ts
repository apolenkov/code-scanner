import { isAbsolute } from "node:path";

import type { DetectorId, OssTool } from "@codescan/core";
import { isRecord, OSS_TOOLS } from "@codescan/core";

export interface QueuedScanRequest {
  readonly targetDir: string;
  readonly streams: readonly DetectorId[];
  readonly ossTools?: readonly OssTool[];
  readonly deadlineAt?: string;
  readonly acknowledgeDrift?: boolean;
  readonly reveal?: boolean;
}

const validStrings = (value: unknown): value is readonly string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((item: unknown) => typeof item === "string" && /^[A-Za-z0-9_-]+$/.test(item));

/** The queue never serializes config, environment, URLs or detector payloads. */
const optionalBoolean = (value: unknown): value is boolean | undefined =>
  value === undefined || typeof value === "boolean";

const validTargetDir = (value: unknown): value is string =>
  typeof value === "string" && isAbsolute(value);

const validDeadlineAt = (value: unknown): boolean =>
  value === undefined ||
  (typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value)));

const validOssTools = (value: unknown): boolean =>
  value === undefined ||
  (validStrings(value) && value.every((tool) => OSS_TOOLS.includes(tool as OssTool)));

type QueuedRequestFields = Record<string, unknown> & {
  readonly targetDir: string;
  readonly streams: readonly string[];
  readonly ossTools?: readonly OssTool[];
  readonly deadlineAt?: string;
  readonly acknowledgeDrift?: boolean;
  readonly reveal?: boolean;
};

const hasValidFields = (value: Record<string, unknown>): value is QueuedRequestFields =>
  validTargetDir(value.targetDir) &&
  validStrings(value.streams) &&
  validDeadlineAt(value.deadlineAt) &&
  validOssTools(value.ossTools) &&
  optionalBoolean(value.reveal) &&
  optionalBoolean(value.acknowledgeDrift) &&
  value.resumeFrom === undefined;

export const queuedRequestOf = (value: unknown): QueuedScanRequest | undefined => {
  if (!isRecord(value) || !hasValidFields(value)) return undefined;
  return {
    targetDir: value.targetDir,
    streams: value.streams,
    ...(value.ossTools === undefined ? {} : { ossTools: value.ossTools }),
    ...(value.deadlineAt === undefined ? {} : { deadlineAt: value.deadlineAt }),
    ...(value.reveal === undefined ? {} : { reveal: value.reveal }),
    ...(value.acknowledgeDrift === undefined ? {} : { acknowledgeDrift: value.acknowledgeDrift }),
  };
};

export const decodeQueuedRequest = (raw: unknown): QueuedScanRequest | undefined => {
  if (typeof raw !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) && parsed.v === 1 ? queuedRequestOf(parsed) : undefined;
  } catch {
    return undefined;
  }
};
