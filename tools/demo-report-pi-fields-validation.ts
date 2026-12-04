/// <reference types="node" />

import type { JsonRecord } from "./demo-report-common.js";
import {
  reportNumber,
  reportRecord,
  reportString,
} from "./demo-report-common.js";

export const PI_NOT_SELECTED = "not-selected";
const PI_PATH_STATUSES = new Set([
  "checked",
  PI_NOT_SELECTED,
  "error",
  "technical-skip",
]);
const PI_SELECTION_REASONS = new Set(["full-mode"]);

export interface PiTokenUsage {
  readonly input: number;
  readonly output: number;
}

export const validatePiTokenUsage = (usage: JsonRecord): PiTokenUsage => {
  const tokens = reportRecord(usage.piTokens);
  const input = reportNumber(tokens?.input);
  const output = reportNumber(tokens?.output);
  if (
    input === undefined ||
    output === undefined ||
    !Number.isSafeInteger(input) ||
    !Number.isSafeInteger(output) ||
    input < 0 ||
    output < 0
  ) {
    throw new Error(
      "demo Pi token usage must include safe non-negative integer input and output counts",
    );
  }
  return { input, output };
};

const validateNotSelectedPiFile = (file: JsonRecord): void => {
  if (file.piReason !== "pi-not-selected") {
    throw new Error(
      "demo not-selected Pi files must carry pi-not-selected reason",
    );
  }
  if (file.piSelectionReason !== undefined) {
    throw new Error("not-selected Pi files cannot carry a selection reason");
  }
};

const validatePiFileStatus = (file: JsonRecord): void => {
  if (
    typeof file.piStatus !== "string" ||
    !PI_PATH_STATUSES.has(file.piStatus)
  ) {
    throw new Error("demo Pi file status is unknown");
  }
  if (file.piStatus === PI_NOT_SELECTED) {
    validateNotSelectedPiFile(file);
    return;
  }
  const reason = reportString(file.piSelectionReason);
  if (reason === undefined || !PI_SELECTION_REASONS.has(reason)) {
    throw new Error("selected Pi files must carry a valid selection reason");
  }
};

export const validatePiFileStatuses = (
  filesByPath: ReadonlyMap<string, JsonRecord>,
): void => {
  for (const file of filesByPath.values()) validatePiFileStatus(file);
};

const PI_PROVENANCE_FIELDS = [
  "providerId",
  "modelId",
  "modelRevision",
  "routeFingerprint",
  "detectorVersion",
  "contractVersion",
] as const;

export const validatePiProvenance = (value: unknown): JsonRecord => {
  const provenance = reportRecord(value);
  if (
    provenance === undefined ||
    PI_PROVENANCE_FIELDS.some(
      (key) => reportString(provenance[key]) === undefined,
    )
  ) {
    throw new Error("demo Pi provenance is missing or malformed");
  }
  return provenance;
};

export const statusCount = (
  filesByPath: ReadonlyMap<string, JsonRecord>,
  status: string,
): number =>
  [...filesByPath.values()].filter((file) => file.piStatus === status).length;
