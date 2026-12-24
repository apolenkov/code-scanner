import type { SQLOutputValue } from "node:sqlite";

import { asString, parseJson } from "../rows/row-codecs.js";

/** Per-stream file-unit counters of a live progress snapshot. */
export interface ScanStreamCoverage {
  readonly checked: number;
  readonly skipped: number;
  readonly errors: number;
}

/** Snapshot of live per-stream progress stored in scans.progress_json.
 * Only stream keys and numbers — never paths, excerpts or free text. */
export interface ScanProgressRecord {
  readonly perStream: Readonly<Record<string, ScanStreamCoverage>>;
  readonly streamActivity: Readonly<Record<string, number>>;
  /** File-unit denominator (sum of group paths + read skips).
   * Absent on rows written before the field existed. */
  readonly files?: number;
}

const isCounter = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const decodeCoverage = (value: unknown, ctx: string): ScanStreamCoverage => {
  if (!isObjectRecord(value)) {
    throw new Error(`history: ${ctx} holds invalid stream coverage`);
  }
  const { checked, skipped, errors, ...rest } = value;
  if (
    Object.keys(rest).length > 0 ||
    !isCounter(checked) ||
    !isCounter(skipped) ||
    !isCounter(errors)
  ) {
    throw new Error(`history: ${ctx} holds invalid stream coverage`);
  }
  return { checked, skipped, errors };
};

const decodeActivityEntry = (entry: unknown, ctx: string): number => {
  if (!isCounter(entry)) {
    throw new Error(`history: ${ctx} holds invalid streamActivity`);
  }
  return entry;
};

const decodeEntries = <T>(
  value: Record<string, unknown>,
  decodeValue: (entry: unknown, ctx: string) => T,
  ctx: string,
): Record<string, T> => {
  const entries = Object.entries(value).map(([key, entry]) => {
    if (key.length === 0) {
      throw new Error(`history: ${ctx} holds an invalid stream key`);
    }
    return [
      key,
      {
        value: decodeValue(entry, ctx),
        enumerable: true,
        writable: true,
        configurable: true,
      },
    ] as const;
  });
  // Null prototype: a custom detector id can be `__proto__`, and a plain
  // `{}` assignment would hit the prototype setter instead of an own key.
  return Object.create(null, Object.fromEntries(entries)) as Record<string, T>;
};

const topRecord = (raw: SQLOutputValue, ctx: string): Record<string, unknown> => {
  const parsed: unknown = parseJson(asString(raw, ctx), ctx);
  if (!isObjectRecord(parsed)) {
    throw new Error(`history: ${ctx} holds invalid progress_json`);
  }
  return parsed;
};

const splitTop = (
  record: Record<string, unknown>,
  ctx: string,
): {
  readonly perStream: Record<string, unknown>;
  readonly activity: Record<string, unknown>;
  readonly files: unknown;
} => {
  // Forward compatibility: a newer writer may add top-level keys — they
  // are ignored. Strictness stays for `perStream`/`streamActivity` values.
  const { perStream, streamActivity, files } = record;
  if (!isObjectRecord(perStream)) {
    throw new Error(`history: ${ctx} holds invalid progress_json`);
  }
  const activity = streamActivity === undefined ? {} : streamActivity;
  if (!isObjectRecord(activity)) {
    throw new Error(`history: ${ctx} holds invalid progress_json`);
  }
  return { perStream, activity, files };
};

/** Strict decoder for scans.progress_json: NULL means no snapshot. */
export const decodeScanProgress = (
  raw: SQLOutputValue,
  ctx: string,
): ScanProgressRecord | undefined => {
  if (raw === null) {
    return undefined;
  }
  const { perStream, activity, files } = splitTop(topRecord(raw, ctx), ctx);
  if (files !== undefined && !isCounter(files)) {
    throw new Error(`history: ${ctx} holds invalid progress files`);
  }
  return {
    perStream: decodeEntries(perStream, decodeCoverage, ctx),
    streamActivity: decodeEntries(activity, decodeActivityEntry, ctx),
    ...(files === undefined ? {} : { files }),
  };
};

/** Encodes a progress snapshot for scans.progress_json. */
export const encodeScanProgress = (record: ScanProgressRecord): string =>
  JSON.stringify({
    perStream: record.perStream,
    streamActivity: record.streamActivity,
    ...(record.files === undefined ? {} : { files: record.files }),
  });
