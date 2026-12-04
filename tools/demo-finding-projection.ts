import {
  isFindingSpan,
  parsePiReviewProvenance,
  PI_REVIEW_REASON_CODES,
  PI_REVIEW_VERDICTS,
} from "@codescan/core";

import type { JsonRecord } from "./demo-report-common.js";
import {
  reportRecord,
  reportRecords,
  reportString,
} from "./demo-report-common.js";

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

const projectReviews = (value: unknown) =>
  reportRecords(value).flatMap((raw) => {
    const sourceId = reportString(raw.sourceId);
    const findingId = reportString(raw.findingId);
    const sourceDetector = reportString(raw.sourceDetector);
    const verdict = reportString(raw.verdict);
    const reason = reportString(raw.reason);
    const span = projectSpan(raw.span);
    const provenance = projectProvenance(raw.provenance);
    if (
      sourceId === undefined ||
      findingId === undefined ||
      sourceDetector === undefined ||
      verdict === undefined ||
      !(PI_REVIEW_VERDICTS as readonly string[]).includes(verdict) ||
      reason === undefined ||
      !(PI_REVIEW_REASON_CODES as readonly string[]).includes(reason) ||
      span === undefined ||
      provenance === undefined
    )
      return [];
    return [
      {
        sourceId,
        findingId,
        sourceDetector,
        verdict,
        reason,
        span,
        provenance,
      },
    ];
  });

/** Rebuild nested metadata so unknown fields cannot carry scan context. */
export const projectFindingEvidence = (finding: JsonRecord) => {
  const span = projectSpan(finding.span);
  return {
    ...(span === undefined ? {} : { span }),
    ...(finding.piReviews === undefined
      ? {}
      : { piReviews: projectReviews(finding.piReviews) }),
  };
};
