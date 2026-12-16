// Merge of Pi reviews inside fusion (spec finding-model, "PiReviews of merged findings are combined preserving all"):
// one review per source ID, the most cautious verdict wins a conflict, and
// the result never depends on the input order.

import type { Finding, PiFindingReview, PiReviewVerdict } from "../../domain/finding.js";
import { compareStrings } from "../cache-deferred/compare.js";

/** Caution order for conflicting reviews of one source: a confirmation
 * keeps the finding flagged, a dispute drops it — the cautious verdict
 * wins, never the input order. */
const PI_VERDICT_CAUTION: Readonly<Record<PiReviewVerdict, number>> = {
  confirm: 2,
  uncertain: 1,
  dispute: 0,
};

/** Total tiebreak below the verdict, so the winner is fully
 * input-order independent even when reason, span or provenance differ. */
const compareReviewsForMerge = (a: PiFindingReview, b: PiFindingReview): number =>
  compareStrings(a.sourceId, b.sourceId) ||
  PI_VERDICT_CAUTION[b.verdict] - PI_VERDICT_CAUTION[a.verdict] ||
  compareStrings(a.reason, b.reason) ||
  a.span.startLine - b.span.startLine ||
  a.span.endLine - b.span.endLine ||
  compareStrings(a.findingId, b.findingId) ||
  compareStrings(a.sourceDetector, b.sourceDetector) ||
  compareStrings(a.provenance.providerId, b.provenance.providerId) ||
  compareStrings(a.provenance.modelId, b.provenance.modelId) ||
  compareStrings(a.provenance.modelRevision, b.provenance.modelRevision) ||
  compareStrings(a.provenance.routeFingerprint, b.provenance.routeFingerprint) ||
  compareStrings(a.provenance.detectorVersion, b.provenance.detectorVersion);

export const mergePiReviews = (members: readonly Finding[]): readonly PiFindingReview[] => {
  const byCaution = members
    .flatMap((member) => member.piReviews ?? [])
    .toSorted(compareReviewsForMerge);
  const bySource = Map.groupBy(byCaution, (review) => review.sourceId);
  return [...bySource.values()]
    .flatMap((reviews) => (reviews[0] === undefined ? [] : [reviews[0]]))
    .toSorted((a, b) => compareStrings(a.sourceId, b.sourceId));
};
