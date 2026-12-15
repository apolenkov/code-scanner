/** Provenance footnote of a finding card: how the finding was seen,
 * without ever touching the matched value. */

import {
  detectorStreamLabel,
  findingEngineLabel,
  streamTag,
  type ViewerFinding,
} from "@codescan/viewer";
import { piReviewReasonLabel } from "@codescan/viewer";

const DetailRow = ({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}) => (
  <>
    <dt className="text-ink-2">{label}</dt>
    <dd>{children}</dd>
  </>
);

const seenByLabel = (finding: ViewerFinding): string => {
  const streams = finding.detectors.map(
    (detector) => `${streamTag(detector)} (${detectorStreamLabel(detector)})`,
  );
  const engines = (finding.engines ?? []).map(
    (engine) => `${engine} (${findingEngineLabel(engine)})`,
  );
  return [...streams, ...engines].join(" · ");
};

const VERDICT_LABELS: Readonly<Record<string, string>> = {
  confirm: "Confirmed",
  dispute: "Disputed",
  uncertain: "Unsure",
};

const piLabel = (finding: ViewerFinding): string => {
  const reviews = finding.piReviews ?? [];
  if (reviews.length === 0) {
    return "No Pi review";
  }
  return reviews
    .map(
      (review) =>
        `${VERDICT_LABELS[review.verdict] ?? review.verdict} · ${piReviewReasonLabel(review.reason)}`,
    )
    .join("; ");
};

export const TechnicalDetails = ({
  finding,
}: {
  readonly finding: ViewerFinding;
}): React.JSX.Element => (
  <details className="mt-1 text-xs">
    <summary className="cursor-pointer text-ink-2">How it was found</summary>
    <dl className="mt-1 grid gap-x-3 gap-y-1 sm:grid-cols-[auto_1fr]">
      <DetailRow label="Seen by">{seenByLabel(finding)}</DetailRow>
      {finding.ruleId !== undefined && (
        <DetailRow label="Rule">
          <code>{finding.ruleId}</code>
        </DetailRow>
      )}
      <DetailRow label="Detector version">
        <code>{finding.detectorVersion}</code>
      </DetailRow>
      <DetailRow label="Pi">{piLabel(finding)}</DetailRow>
      {finding.paths.length > 1 && (
        <DetailRow label="Also in">
          <ul className="font-mono">
            {finding.paths.slice(1).map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
        </DetailRow>
      )}
    </dl>
  </details>
);
