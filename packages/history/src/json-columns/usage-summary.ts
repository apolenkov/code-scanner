import type { ScanUsage } from "@codescan/core";
import { isRecord } from "@codescan/core";

import { decodeScanSummary } from "./summary-decode.js";

const usageOf = (summary: unknown): ScanUsage | undefined => decodeScanSummary(summary).usage;

/** Merge validated incremental usage while preserving existing summary fields. */
const mergeUsage = (previous: unknown, next: unknown): unknown => {
  if (next === undefined) return previous;
  const before = usageOf(previous);
  const after = usageOf(next);
  if (after === undefined) {
    // A partial summary without decodable usage must not discard what the
    // previous one already accumulated (the documented contract is to
    // preserve existing fields).
    return { ...(previous as object), ...(next as object) };
  }
  if (before === undefined) return { ...(previous as object), ...(next as object) };
  return {
    ...(previous as object),
    ...(next as object),
    usage: {
      piCalls: before.piCalls + after.piCalls,
      piAttempts: before.piAttempts + after.piAttempts,
      piTokens: {
        input: before.piTokens.input + after.piTokens.input,
        output: before.piTokens.output + after.piTokens.output,
      },
    },
  };
};

const withoutKey = (record: Record<string, unknown>, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(record).filter(([entryKey]) => entryKey !== key));

export const mergeSummaryUsage = (previous: unknown, next: unknown): unknown => {
  const merged = mergeUsage(previous, next);
  if (!isRecord(merged)) return merged;
  const rest = withoutKey(merged, "cachePermissionsWarning");
  const warned =
    decodeScanSummary(previous).cachePermissionsWarning === true ||
    decodeScanSummary(next).cachePermissionsWarning === true;
  return { ...rest, ...(warned ? { cachePermissionsWarning: true } : {}) };
};

export const hasUsage = (value: unknown): boolean => usageOf(value) !== undefined;

/** The summary fragment a reopened scan keeps: validated usage only —
 * the finished run's terminal fields are stale the moment it resumes. */
export const usageOnlySummary = (
  summary: unknown,
): { readonly usage?: ScanUsage; readonly cachePermissionsWarning?: boolean } | undefined => {
  const usage = usageOf(summary);
  const marker = decodeScanSummary(summary).cachePermissionsWarning;
  if (usage === undefined && marker !== true) return undefined;
  return {
    ...(usage === undefined ? {} : { usage }),
    ...(marker === true ? { cachePermissionsWarning: true } : {}),
  };
};
