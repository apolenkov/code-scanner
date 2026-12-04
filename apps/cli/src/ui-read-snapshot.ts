// Safe-shape decoding of persisted scan snapshots: stored JSON fields are
// re-validated against the token shapes the write path enforced, so
// malformed historical values never reach the API DTOs.

import type {
  DetectorId,
  PiCoverageSummary,
  PiGateSummary,
  PiReviewProvenance,
  ScanUsage,
} from "@codescan/core";
import { isRecord } from "@codescan/core";
import type { ScanRequestSnapshot } from "@codescan/history";
import { decodeScanSummary } from "@codescan/history";

import type { ApiScanRequest } from "./ui-dto.js";
import { isIsoInstant, OSS_TOOLS } from "./ui-dto.js";

const safeId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const safeDetectorVersion = /^[A-Za-z0-9][A-Za-z0-9._:+@-]{0,255}$/;
/** A recorded stream id is a builtin detector id or a config-declared
 * customDetector id — the write path validates both to this token shape
 * (STREAM_ID_PATTERN in ui-api.ts, CUSTOM_ID_PATTERN in
 * custom-specs.ts). Re-checking the shape keeps malformed historical
 * values out of the DTO; DETECTOR_IDS membership is not the read
 * contract — it would drop every custom id. */
// Bounded like safeId/safeDetectorVersion: an unbounded historical value
// would be echoed into the catalogue UI verbatim.
const safeStreamId = /^[A-Za-z0-9_-]{1,64}$/;

export const isSafeDetectorId = (value: unknown): value is DetectorId =>
  typeof value === "string" && safeStreamId.test(value);

const safeStrings = (values: unknown, pattern: RegExp): readonly string[] =>
  Array.isArray(values)
    ? values.filter(
        (value): value is string =>
          typeof value === "string" && pattern.test(value),
      )
    : [];

export const requestFromSnapshot = (
  request: ScanRequestSnapshot | undefined,
): ApiScanRequest | null => {
  if (request === undefined) {
    return null;
  }
  const snapshot = isRecord(request) ? request : undefined;
  const ossTools = OSS_TOOLS.filter((tool) =>
    safeStrings(snapshot?.ossTools, safeId).includes(tool),
  );
  const judge = snapshot?.judge;
  const deadlineAt = isIsoInstant(snapshot?.deadlineAt)
    ? snapshot.deadlineAt
    : undefined;
  const detectors = safeStrings(snapshot?.detectors, safeDetectorVersion);
  return {
    streams: safeStrings(snapshot?.streams, safeStreamId).filter(
      isSafeDetectorId,
    ),
    ...(ossTools.length === 0 ? {} : { ossTools }),
    ...(judge === "jev" || judge === "off" ? { judge } : {}),
    ...(deadlineAt === undefined ? {} : { deadlineAt }),
    ...(detectors.length === 0 ? {} : { detectors }),
  };
};

export const usageFromSummary = (summary: unknown): ScanUsage | null =>
  decodeScanSummary(summary).usage ?? null;

/** Pi aggregate evidence is stored under summary.pi, the gate block under
 * summary.piGate; expose only the fields the UI contract carries and omit
 * malformed historical values. */
export const piEvidenceFromSummary = (
  summary: unknown,
): {
  readonly piCoverage?: PiCoverageSummary;
  readonly piProvenance?: PiReviewProvenance | null;
  readonly piGate?: PiGateSummary;
} => {
  const decoded = decodeScanSummary(summary);
  const pi = decoded.pi;
  return {
    ...(pi?.piCoverage === undefined ? {} : { piCoverage: pi.piCoverage }),
    ...(pi?.piProvenance === undefined
      ? {}
      : { piProvenance: pi.piProvenance }),
    ...(decoded.piGate === undefined ? {} : { piGate: decoded.piGate }),
  };
};

export const cacheWarningFromSummary = (
  summary: unknown,
): { readonly cachePermissionsWarning?: boolean } =>
  decodeScanSummary(summary).cachePermissionsWarning === true
    ? { cachePermissionsWarning: true }
    : {};
