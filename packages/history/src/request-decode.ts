// Decoder of scans.request_json: the snapshot is trusted by export and by
// add-stream (which starts a new run from it), so required fields are
// checked here rather than assumed.

import { isRecord, parsePiReviewProvenance } from "@codescan/core";

import type { ScanRequestSnapshot } from "./history-types.js";

const stringList = (value: unknown): boolean =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const safeCount = (value: unknown): boolean =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isString = (value: unknown): boolean => typeof value === "string";

/** A per-field sha256: an empty string means the snapshot lost its hash,
 * not that the input was empty. */
const sha256 = (value: unknown): boolean => isString(value) && value !== "";

const inputHashes = (value: unknown): boolean =>
  isRecord(value) &&
  sha256(value.internalDomains) &&
  sha256(value.roster) &&
  sha256(value.customSpecs);

const unitInterval = (value: unknown): boolean =>
  typeof value === "number" && value >= 0 && value <= 1;

const piGateIdentity = (value: unknown): boolean =>
  isRecord(value) &&
  isString(value.url) &&
  isString(value.model) &&
  unitInterval(value.threshold) &&
  isString(value.questionsVersion) &&
  safeCount(value.timeoutMs) &&
  (value.modelRevision === undefined || isString(value.modelRevision)) &&
  (value.routeFingerprint === undefined || isString(value.routeFingerprint));

// Stream ids are token-checked where they are used (the UI read model
// filters members), so a damaged member does not hide the whole scan.
const REQUIRED: Readonly<Record<string, (value: unknown) => boolean>> = {
  streams: stringList,
  detectors: stringList,
  maxFileBytes: safeCount,
  inputHashes,
};

const OPTIONAL: Readonly<Record<string, (value: unknown) => boolean>> = {
  ossTools: stringList,
  judge: (value) => value === "jev" || value === "off",
  deadlineAt: isString,
  piMaxFiles: safeCount,
  piMode: (value) => value === "full" || value === "triage",
  piTriageThreshold: unitInterval,
  piReviewProvenance: (value) => parsePiReviewProvenance(value) !== undefined,
  piGate: piGateIdentity,
};

/** Name of the first invalid field, or undefined for a valid snapshot. */
const invalidRequestField = (parsed: unknown): string | undefined => {
  if (!isRecord(parsed)) return "root";
  if (parsed.v !== 1) return "v";
  const missing = Object.entries(REQUIRED).find(
    ([key, valid]) => !valid(parsed[key]),
  );
  if (missing !== undefined) return missing[0];
  return Object.entries(OPTIONAL).find(
    ([key, valid]) => parsed[key] !== undefined && !valid(parsed[key]),
  )?.[0];
};

/** Validated snapshot from parsed JSON; throws with the offending field. */
export const decodeScanRequest = (
  parsed: unknown,
  ctx: string,
): ScanRequestSnapshot => {
  const invalid = invalidRequestField(parsed);
  if (invalid !== undefined) {
    throw new Error(`history: ${ctx} holds invalid ${invalid}`);
  }
  // Every field of ScanRequestSnapshot was checked by invalidRequestField.
  return parsed as ScanRequestSnapshot;
};
