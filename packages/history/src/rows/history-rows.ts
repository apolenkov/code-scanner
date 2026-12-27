// File row decoders and persisted verdict rules. Finding rows live in
// history-finding-rows.ts so each boundary stays small and focused.

import type { DetectorId, PiPathStatus, SkipReason, Verdict } from "@codescan/core";
import {
  isDetectorId,
  isOssTool,
  PI_PATH_REASONS,
  PI_PATH_STATUSES,
  PI_SELECTION_REASONS,
  SKIP_REASONS,
  VERDICTS,
} from "@codescan/core";

import type { ConsolidatedFileRow, GroupStreamStatus, HistoryFileRow } from "../history-store.js";
import { GROUP_STREAM_STATUSES } from "../history-store.js";
import type { Row } from "./row-codecs.js";
import { asString, asStringList, column, oneOf, optString, parseJson } from "./row-codecs.js";

// A colon cannot occur in a detector id. Keep canonical subset keys in
// the same atomic JSON record, separate from public stream counters.
const parseStreamMap = (
  raw: string,
  ctx: string,
): Pick<HistoryFileRow, "streams" | "ossStates"> => {
  const parsed = parseJson(raw, ctx);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`history: ${ctx} is not an object`);
  }
  const entries = Object.entries(parsed as Record<string, unknown>).map(([id, status]) => {
    if (!(id.startsWith("oss:") && isOssTool(id.slice("oss:".length))) && !isDetectorId(id)) {
      throw new TypeError(`history: ${ctx} has an invalid id`);
    }
    return [
      id,
      oneOf(typeof status === "string" ? status : "", GROUP_STREAM_STATUSES, ctx),
    ] as const;
  });
  const streams = new Map(entries.filter(([id]) => isDetectorId(id)));
  const tools = entries.flatMap(([id, status]) => {
    const tool = id.slice("oss:".length);
    return id.startsWith("oss:") && isOssTool(tool) ? [[tool, status] as const] : [];
  });
  return tools.length === 0 ? { streams } : { streams, ossStates: new Map(tools) };
};

interface OptionalColumnSpec<T extends string> {
  readonly name: string;
  readonly allowed: readonly T[];
  readonly ctx: string;
}

const optionalColumn = <T extends string>(row: Row, spec: OptionalColumnSpec<T>): T | undefined => {
  const value = column(row, spec.name);
  return value === null ? undefined : oneOf(asString(value, spec.ctx), spec.allowed, spec.ctx);
};

const piFieldsFromRow = (
  row: Row,
  ctx: string,
): Pick<HistoryFileRow, "piStatus" | "piReason" | "piSelectionReason"> => {
  const piStatus = optionalColumn(row, {
    name: "pi_status",
    allowed: PI_PATH_STATUSES,
    ctx: `${ctx}.pi_status`,
  });
  const piReason = optionalColumn(row, {
    name: "pi_reason",
    allowed: PI_PATH_REASONS,
    ctx: `${ctx}.pi_reason`,
  });
  const piSelectionReason = optionalColumn(row, {
    name: "pi_selection_reason",
    allowed: PI_SELECTION_REASONS,
    ctx: `${ctx}.pi_selection_reason`,
  });
  return {
    ...(piStatus === undefined ? {} : { piStatus }),
    ...(piReason === undefined ? {} : { piReason }),
    ...(piSelectionReason === undefined ? {} : { piSelectionReason }),
  };
};

/** Decodes a `files` row. */
export const fileFromRow = (row: Row): HistoryFileRow => {
  const ctx = "files";
  const skipReason = optString(column(row, "skip_reason"), ctx);
  return {
    path: asString(column(row, "path"), ctx),
    sha256: asString(column(row, "sha256"), ctx),
    verdict: oneOf(asString(column(row, "verdict"), ctx), VERDICTS, `${ctx}.verdict`),
    skipReason:
      skipReason === undefined
        ? undefined
        : oneOf<SkipReason>(skipReason, SKIP_REASONS, `${ctx}.skip_reason`),
    errorCode: optString(column(row, "error_code"), ctx),
    ...parseStreamMap(asString(column(row, "streams_json"), ctx), `${ctx}.streams_json`),
    ...piFieldsFromRow(row, ctx),
  };
};

/** Decodes a file row with findings on its current content version. */
export const consolidatedFileFromRow = (row: Row): ConsolidatedFileRow => {
  const ctx = "files.finding_ids";
  return {
    ...fileFromRow(row),
    findingIds: asStringList(parseJson(asString(column(row, "finding_ids"), ctx), ctx), ctx),
  };
};

interface FileVerdictParts {
  readonly verdict: Verdict;
  readonly skipReason: SkipReason | undefined;
  readonly errorCode: string | undefined;
}

export interface FileVerdictInput {
  readonly freshErrorCode: string | undefined;
  readonly freshSkipReason: SkipReason | undefined;
  readonly streams: ReadonlyMap<DetectorId, GroupStreamStatus>;
  readonly flagged: boolean;
  readonly priorErrorCode: string | undefined;
  readonly piStatus: PiPathStatus | undefined;
}

/** Errors and findings take precedence, then a fresh read skip, then
 * unchecked Pi/stream state, then clean. Technical skips use detector-skip. */
export const fileVerdictParts = (input: FileVerdictInput): FileVerdictParts => {
  const statuses = new Set(input.streams.values());
  if (input.freshErrorCode !== undefined || statuses.has("error")) {
    return {
      verdict: "error",
      skipReason: undefined,
      errorCode: input.freshErrorCode ?? input.priorErrorCode,
    };
  }
  if (input.flagged) {
    return { verdict: "flagged", skipReason: undefined, errorCode: undefined };
  }
  if (input.freshSkipReason !== undefined) {
    return {
      verdict: "skipped",
      skipReason: input.freshSkipReason,
      errorCode: undefined,
    };
  }
  if (statuses.has("skipped") || (input.piStatus !== undefined && input.piStatus !== "checked")) {
    return {
      verdict: "skipped",
      skipReason: "detector-skip",
      errorCode: undefined,
    };
  }
  return { verdict: "clean", skipReason: undefined, errorCode: undefined };
};

/** Extracts a `groups_done` resume key. */
export const resumeKeyFromRow = (row: Row): string =>
  asString(column(row, "resume_key"), "groups_done");
