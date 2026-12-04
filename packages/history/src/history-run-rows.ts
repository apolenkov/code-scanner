// Row decoders for scan request/run metadata and judge overlays.

import type { SQLOutputValue } from "node:sqlite";

import { CONFIDENCES } from "@codescan/core";

import type {
  JudgmentRecord,
  ScanRecord,
  ScanRequestSnapshot,
  ScanRunRecord,
} from "./history-store.js";
import { HISTORY_SCAN_STATUSES, SCAN_RUN_KINDS } from "./history-store.js";
import { decodeScanRequest } from "./request-decode.js";
import type { Row } from "./row-codecs.js";
import {
  asInt,
  asString,
  asStringList,
  column,
  oneOf,
  optInt,
  optString,
  parseJson,
} from "./row-codecs.js";
import { decodeScanProgress } from "./scan-progress-json.js";
import { decodeStreamState } from "./stream-state-json.js";

const parseRequest = (
  raw: SQLOutputValue,
  ctx: string,
): ScanRequestSnapshot | undefined => {
  if (raw === null) {
    return undefined;
  }
  const parsed = parseJson(asString(raw, ctx), ctx);
  return decodeScanRequest(parsed, ctx);
};

export const scanFromRow = (row: Row): ScanRecord => {
  const ctx = "scans";
  const summary = column(row, "summary_json");
  return {
    id: asString(column(row, "id"), ctx),
    targetDir: asString(column(row, "target_dir"), ctx),
    headSha: optString(column(row, "head_sha"), ctx),
    startedAt: asInt(column(row, "started_at"), ctx),
    finishedAt: optInt(column(row, "finished_at"), ctx),
    status: oneOf(
      asString(column(row, "status"), ctx),
      HISTORY_SCAN_STATUSES,
      ctx,
    ),
    streams: asStringList(
      parseJson(asString(column(row, "streams_json"), ctx), ctx),
      ctx,
    ),
    configHash: asString(column(row, "config_hash"), ctx),
    reveal: asInt(column(row, "reveal"), ctx) === 1,
    progressDone: asInt(column(row, "progress_done"), ctx),
    progressTotal: asInt(column(row, "progress_total"), ctx),
    summary:
      summary === null
        ? undefined
        : parseJson(asString(summary, ctx), `${ctx}.summary_json`),
    request: parseRequest(column(row, "request_json"), `${ctx}.request_json`),
    progress: decodeScanProgress(
      column(row, "progress_json"),
      `${ctx}.progress_json`,
    ),
    streamState: decodeStreamState(
      column(row, "stream_state_json"),
      `${ctx}.stream_state_json`,
    ),
  };
};

export const scanRunFromRow = (row: Row): ScanRunRecord => {
  const ctx = "scan_runs";
  const detail = column(row, "detail_json");
  return {
    id: asInt(column(row, "id"), ctx),
    scanId: asString(column(row, "scan_id"), ctx),
    kind: oneOf(
      asString(column(row, "kind"), ctx),
      SCAN_RUN_KINDS,
      `${ctx}.kind`,
    ),
    streamKey: optString(column(row, "detector_id"), ctx),
    detectorFp: optString(column(row, "detector_fp"), ctx),
    inputFp: optString(column(row, "input_fp"), ctx),
    status: oneOf(
      asString(column(row, "status"), ctx),
      HISTORY_SCAN_STATUSES,
      `${ctx}.status`,
    ),
    startedAt: asInt(column(row, "started_at"), ctx),
    finishedAt: optInt(column(row, "finished_at"), ctx),
    doneAtStart: asInt(column(row, "done_at_start"), ctx),
    doneAtEnd: optInt(column(row, "done_at_end"), ctx),
    detail:
      detail === null
        ? undefined
        : parseJson(asString(detail, ctx), `${ctx}.detail_json`),
  };
};

export const judgmentFromRow = (
  row: Row,
): readonly [string, JudgmentRecord] => [
  asString(column(row, "finding_id"), "judgments"),
  {
    inputHash: asString(column(row, "input_hash"), "judgments"),
    judgeFp: asString(column(row, "judge_fp"), "judgments"),
    confidence: oneOf(
      asString(column(row, "confidence"), "judgments"),
      CONFIDENCES,
      "judgments.confidence",
    ),
  },
];
