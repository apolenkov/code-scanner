import { isSafePiReason, isSafePiReviewReason } from "@codescan/viewer";

/** Pi report block checks for the dashboard HTTP boundary. Kept separate from
 * the older scan DTO guards so they remain small and independently testable. */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === "string";

const isSafeCode = (value: unknown): value is string =>
  isString(value) && /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,255}$/.test(value);

const isNumber = (value: unknown): value is number => typeof value === "number";

const isCount = (value: unknown): value is number =>
  isNumber(value) && Number.isSafeInteger(value) && value >= 0;

const isOneOf = (value: unknown, values: ReadonlySet<string>): boolean =>
  typeof value === "string" && values.has(value);

const PI_PATH_STATUSES = new Set([
  "checked",
  "not-selected",
  "error",
  "technical-skip",
]);
const PI_SELECTION_REASONS = new Set([
  "full-mode",
  "agw-oss-finding",
  "laya-threshold",
  "first-phase-uncertain",
]);

const isUnitInterval = (value: unknown): value is number =>
  isNumber(value) && Number.isFinite(value) && value >= 0 && value <= 1;

type SpanCheck = (value: unknown) => boolean;

export const isPiCoverage = (v: unknown): boolean =>
  isRecord(v) &&
  (v.mode === "full" || v.mode === "triage") &&
  (v.threshold === undefined
    ? v.mode !== "triage"
    : isUnitInterval(v.threshold)) &&
  isCount(v.eligible) &&
  isCount(v.selected) &&
  isCount(v.checked) &&
  isCount(v.notSelected) &&
  isCount(v.errors) &&
  isCount(v.technicalSkipped) &&
  isCount(v.calls) &&
  v.eligible === v.selected + v.notSelected &&
  v.selected === v.checked + v.errors + v.technicalSkipped;

const PI_GATE_REASONS = new Set([
  "enabled",
  "no-address",
  "opt-out",
  "no-pi",
  "unpinned",
  "invalid-url",
  "probe-failed",
  "pin-mismatch",
  "pi-gate-disabled",
]);

/** The persisted gate block: a resolved status (closed reason set, safe
 * tokens, unit-interval threshold) plus optional live-call accounting. */
export const isPiGate = (v: unknown): boolean =>
  isRecord(v) &&
  isRecord(v.status) &&
  typeof v.status.enabled === "boolean" &&
  isOneOf(v.status.reason, PI_GATE_REASONS) &&
  (v.status.model === undefined || isSafeCode(v.status.model)) &&
  (v.status.revision === undefined || isSafeCode(v.status.revision)) &&
  (v.status.threshold === undefined || isUnitInterval(v.status.threshold)) &&
  (v.usage === undefined ||
    (isRecord(v.usage) &&
      isCount(v.usage.calls) &&
      isCount(v.usage.input) &&
      isCount(v.usage.output)));

export const isPiProvenance = (v: unknown): boolean =>
  isRecord(v) &&
  isSafeCode(v.providerId) &&
  isSafeCode(v.modelId) &&
  isSafeCode(v.modelRevision) &&
  isSafeCode(v.routeFingerprint) &&
  isSafeCode(v.detectorVersion) &&
  v.contractVersion === "pi-review-v1";

export const isPiFileEvidence = (v: Record<string, unknown>): boolean =>
  (v.piStatus === undefined || isOneOf(v.piStatus, PI_PATH_STATUSES)) &&
  (v.piReason === undefined || isSafePiReason(v.piReason)) &&
  (v.piSelectionReason === undefined ||
    isOneOf(v.piSelectionReason, PI_SELECTION_REASONS));

export const isPiReview = (v: unknown, isSpan: SpanCheck): boolean =>
  isRecord(v) &&
  isSafeCode(v.sourceId) &&
  isSafeCode(v.findingId) &&
  isSafeCode(v.sourceDetector) &&
  (v.verdict === "confirm" ||
    v.verdict === "dispute" ||
    v.verdict === "uncertain") &&
  isSafePiReviewReason(v.reason) &&
  isSpan(v.span) &&
  isPiProvenance(v.provenance);
