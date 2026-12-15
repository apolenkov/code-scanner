// Projects validated finding spans and Pi reviews without raw scan context.
import {
  isFindingSpan,
  parsePiReviewProvenance,
  PI_REVIEW_REASON_CODES,
  PI_REVIEW_VERDICTS,
} from "@codescan/core";

import type { JsonRecord } from "../demo-report/demo-report-common.js";
import { reportRecord, reportRecords, reportString } from "../demo-report/demo-report-common.js";

const projectSpan = (value: unknown) => {
  const raw = reportRecord(value);
  const span = { startLine: raw?.startLine, endLine: raw?.endLine };
  return isFindingSpan(span) ? span : undefined;
};

const projectProvenance = (value: unknown) => {
  const raw = reportRecord(value);
  return parsePiReviewProvenance({
    providerId: raw?.providerId,
    modelId: raw?.modelId,
    modelRevision: raw?.modelRevision,
    routeFingerprint: raw?.routeFingerprint,
    detectorVersion: raw?.detectorVersion,
    contractVersion: raw?.contractVersion,
  });
};

const hasReviewFields = (raw: JsonRecord): boolean => {
  const verdict = reportString(raw.verdict);
  const reason = reportString(raw.reason);
  return (
    reportString(raw.sourceId) !== undefined &&
    reportString(raw.findingId) !== undefined &&
    reportString(raw.sourceDetector) !== undefined &&
    verdict !== undefined &&
    (PI_REVIEW_VERDICTS as readonly string[]).includes(verdict) &&
    reason !== undefined &&
    (PI_REVIEW_REASON_CODES as readonly string[]).includes(reason) &&
    projectSpan(raw.span) !== undefined &&
    projectProvenance(raw.provenance) !== undefined
  );
};

const projectReview = (raw: JsonRecord) => {
  const sourceId = reportString(raw.sourceId);
  const findingId = reportString(raw.findingId);
  const sourceDetector = reportString(raw.sourceDetector);
  const verdict = reportString(raw.verdict);
  const reason = reportString(raw.reason);
  const span = projectSpan(raw.span);
  const provenance = projectProvenance(raw.provenance);
  if (!hasReviewFields(raw) || sourceId === undefined || findingId === undefined) return undefined;
  if (sourceDetector === undefined || verdict === undefined || reason === undefined)
    return undefined;
  if (span === undefined || provenance === undefined) return undefined;
  return { sourceId, findingId, sourceDetector, verdict, reason, span, provenance };
};

const projectReviews = (value: unknown): readonly JsonRecord[] =>
  reportRecords(value).flatMap((raw) => {
    const review = projectReview(raw);
    return review === undefined ? [] : [review];
  });

/** Rebuild nested metadata so unknown fields cannot carry scan context. */
export const projectFindingEvidence = (finding: JsonRecord): JsonRecord => {
  const span = projectSpan(finding.span);
  return {
    ...(span === undefined ? {} : { span }),
    ...(finding.piReviews === undefined ? {} : { piReviews: projectReviews(finding.piReviews) }),
  };
};
