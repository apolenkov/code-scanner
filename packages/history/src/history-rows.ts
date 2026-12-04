// File row decoders and persisted verdict rules. Finding rows live in
// history-finding-rows.ts so each boundary stays small and focused.

import type {
  DetectorId,
  PiPathStatus,
  SkipReason,
  Verdict,
} from "@codescan/core";
import {
  isDetectorId,
  PI_PATH_REASONS,
  PI_PATH_STATUSES,
  PI_SELECTION_REASONS,
  SKIP_REASONS,
  VERDICTS,
} from "@codescan/core";

import type {
  ConsolidatedFileRow,
  GroupStreamStatus,
  HistoryFileRow,
} from "./history-store.js";
import { GROUP_STREAM_STATUSES } from "./history-store.js";
import type { Row } from "./row-codecs.js";
import {
  asString,
  asStringList,
  column,
  oneOf,
  optString,
  parseJson,
} from "./row-codecs.js";

const parseStreamMap = (
  raw: string,
  ctx: string,
): ReadonlyMap<DetectorId, GroupStreamStatus> => {
  const parsed = parseJson(raw, ctx);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`history: ${ctx} is not an object`);
  }
  const entries = Object.entries(parsed as Record<string, unknown>).map(
    ([id, status]) => {
      if (!isDetectorId(id)) {
        throw new TypeError(`history: ${ctx} has an invalid id`);
      }
      return [
        id,
        oneOf(
          typeof status === "string" ? status : "",
          GROUP_STREAM_STATUSES,
          ctx,
        ),
      ] as const;
    },
  );
  return new Map(entries);
};

const piFieldsFromRow = (
  row: Row,
  ctx: string,
): Pick<HistoryFileRow, "piStatus" | "piReason" | "piSelectionReason"> => ({
  ...(column(row, "pi_status") === null
    ? {}
    : {
        piStatus: oneOf(
          asString(column(row, "pi_status"), ctx),
          PI_PATH_STATUSES,
          `${ctx}.pi_status`,
        ),
      }),
  ...(column(row, "pi_reason") === null
    ? {}
    : {
        piReason: oneOf(
          asString(column(row, "pi_reason"), ctx),
          PI_PATH_REASONS,
          `${ctx}.pi_reason`,
        ),
      }),
  ...(column(row, "pi_selection_reason") === null
    ? {}
    : {
        piSelectionReason: oneOf(
          asString(column(row, "pi_selection_reason"), ctx),
          PI_SELECTION_REASONS,
          `${ctx}.pi_selection_reason`,
        ),
      }),
});

/** Decodes a `files` row. */
export const fileFromRow = (row: Row): HistoryFileRow => {
  const ctx = "files";
  const skipReason = optString(column(row, "skip_reason"), ctx);
  return {
    path: asString(column(row, "path"), ctx),
    sha256: asString(column(row, "sha256"), ctx),
    verdict: oneOf(
      asString(column(row, "verdict"), ctx),
      VERDICTS,
      `${ctx}.verdict`,
    ),
    skipReason:
      skipReason === undefined
        ? undefined
        : oneOf<SkipReason>(skipReason, SKIP_REASONS, `${ctx}.skip_reason`),
    errorCode: optString(column(row, "error_code"), ctx),
    streams: parseStreamMap(
      asString(column(row, "streams_json"), ctx),
      `${ctx}.streams_json`,
    ),
    ...piFieldsFromRow(row, ctx),
  };
};

/** Decodes a file row with findings on its current content version. */
export const consolidatedFileFromRow = (row: Row): ConsolidatedFileRow => {
  const ctx = "files.finding_ids";
  return {
    ...fileFromRow(row),
    findingIds: asStringList(
      parseJson(asString(column(row, "finding_ids"), ctx), ctx),
      ctx,
    ),
  };
};

interface FileVerdictParts {
  readonly verdict: Verdict;
  readonly skipReason: SkipReason | undefined;
  readonly errorCode: string | undefined;
}

/** Errors and findings take precedence, then a fresh read skip, then
 * unchecked Pi/stream state, then clean. Technical skips use detector-skip. */
export const fileVerdictParts = (
  freshErrorCode: string | undefined,
  freshSkipReason: SkipReason | undefined,
  streams: ReadonlyMap<DetectorId, GroupStreamStatus>,
  flagged: boolean,
  priorErrorCode: string | undefined,
  piStatus: PiPathStatus | undefined,
): FileVerdictParts => {
  const statuses = new Set(streams.values());
  if (freshErrorCode !== undefined || statuses.has("error")) {
    return {
      verdict: "error",
      skipReason: undefined,
      errorCode: freshErrorCode ?? priorErrorCode,
    };
  }
  if (flagged) {
    return { verdict: "flagged", skipReason: undefined, errorCode: undefined };
  }
  if (freshSkipReason !== undefined) {
    return {
      verdict: "skipped",
      skipReason: freshSkipReason,
      errorCode: undefined,
    };
  }
  if (
    statuses.has("skipped") ||
    (piStatus !== undefined && piStatus !== "checked")
  ) {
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
