import type { PiFindingReview } from "@codescan/core";
import {
  isDetectorId,
  isFindingSpan,
  isRecord,
  parsePiReviewProvenance,
  PI_REVIEW_REASON_CODES,
  PI_REVIEW_VERDICTS,
} from "@codescan/core";

import type { Row } from "../row-codecs/row-codecs.js";
import { asString, column, parseJson } from "../row-codecs/row-codecs.js";

const REVIEW_KEYS = new Set([
  "sourceId",
  "findingId",
  "sourceDetector",
  "verdict",
  "reason",
  "span",
  "provenance",
]);
const SAFE_SOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;

const hasExactKeys = (record: Record<string, unknown>, expected: ReadonlySet<string>): boolean =>
  Object.keys(record).length === expected.size &&
  Object.keys(record).every((key) => expected.has(key));

const isOneOf = (value: unknown, allowed: readonly string[]): value is string =>
  typeof value === "string" && allowed.includes(value);

const piReviewFromJson = (value: unknown): value is PiFindingReview => {
  if (!isRecord(value) || !hasExactKeys(value, REVIEW_KEYS)) return false;
  return (
    typeof value.sourceId === "string" &&
    SAFE_SOURCE_ID.test(value.sourceId) &&
    typeof value.findingId === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value.findingId) &&
    typeof value.sourceDetector === "string" &&
    isDetectorId(value.sourceDetector) &&
    isOneOf(value.verdict, PI_REVIEW_VERDICTS) &&
    isOneOf(value.reason, PI_REVIEW_REASON_CODES) &&
    isFindingSpan(value.span) &&
    parsePiReviewProvenance(value.provenance) !== undefined
  );
};

export const piReviewsFromRow = (row: Row, ctx: string): readonly PiFindingReview[] | undefined => {
  const raw = column(row, "pi_reviews_json");
  if (raw === null) return undefined;
  const parsed = parseJson(asString(raw, ctx), ctx);
  if (!Array.isArray(parsed) || !parsed.every(piReviewFromJson)) {
    throw new TypeError(`history: ${ctx} has invalid Pi reviews`);
  }
  return parsed;
};
