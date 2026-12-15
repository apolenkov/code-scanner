// Expandable finding details with provenance, streams and Pi reviews.
import { StreamTag } from "../analysis-evidence/engine-coverage.js";
import type { ViewerFinding } from "../model/model.js";
import { piReviewReasonLabel } from "../model/pi-reason.js";
import { detectorStreamLabel, findingEngineLabel, findingKindLabel } from "./finding-labels.js";

const UNKNOWN_SOURCE = "Unknown (not recorded)";

export type ExcerptMode = "masked" | "revealed" | "not-stored";

/** Excerpt display mode of the loaded report — the summary's explicit
 * mode, else inferred from the reveal flag (masked is the default). */
export const excerptModeOf = (
  summary:
    | {
        readonly excerptMode?: ExcerptMode;
        readonly reveal?: boolean;
      }
    | undefined,
): ExcerptMode => summary?.excerptMode ?? (summary?.reveal === true ? "revealed" : "masked");

interface LineSpan {
  readonly startLine: number;
  readonly endLine: number;
}

const lineSpanLabel = (span: LineSpan): string => {
  const start = `L${String(span.startLine)}`;
  if (span.startLine === span.endLine) return start;
  return `${start}–L${String(span.endLine)}`;
};

const findingSpanLabel = (finding: ViewerFinding): string =>
  finding.span === undefined ? "File-level" : lineSpanLabel(finding.span);

const guidanceLine = (finding: ViewerFinding): string => {
  if (finding.span === undefined) return "the file";
  if (finding.span.startLine === finding.span.endLine) {
    return `line ${String(finding.span.startLine)}`;
  }
  return `lines ${String(finding.span.startLine)}–${String(finding.span.endLine)}`;
};

const guidance = (finding: ViewerFinding, excerptMode: ExcerptMode): string => {
  const line = guidanceLine(finding);
  const verify = `Open the source file at ${line} to verify.`;
  if (excerptMode === "revealed") {
    return `This report used --reveal and may contain the complete matched value. A finding is a signal, not proof of a secret. ${verify}`;
  }
  if (excerptMode === "not-stored") {
    return `This reveal scan does not store excerpts in local history. A finding is a signal, not proof of a secret. ${verify}`;
  }
  return `This is a masked excerpt, not the complete value. A finding is a signal, not proof of a secret. ${verify}`;
};

const DetailRow = ({
  label,
  mono = false,
  children,
}: {
  readonly label: string;
  readonly mono?: boolean;
  readonly children: React.ReactNode;
}) => (
  <>
    <dt className="text-zinc-400">{label}</dt>
    <dd className={mono ? "flex flex-wrap gap-x-2 font-mono" : undefined}>{children}</dd>
  </>
);

const SourceList = <T extends string>({
  items,
  itemLabel,
  tagged = false,
}: {
  readonly items: readonly T[];
  readonly itemLabel: (item: T) => string;
  readonly tagged?: boolean;
}) =>
  items.length === 0 ? (
    UNKNOWN_SOURCE
  ) : (
    <span className="flex flex-wrap gap-x-2">
      {items.map((item) => (
        <span key={item}>
          {tagged && <StreamTag stream={item} />} {itemLabel(item)} <code>({item})</code>
        </span>
      ))}
    </span>
  );

const PiReviews = ({ finding }: { readonly finding: ViewerFinding }) =>
  finding.piReviews === undefined || finding.piReviews.length === 0 ? null : (
    <div className="mt-2 border-t border-zinc-800 pt-2">
      <h3 className="text-xs font-medium text-zinc-200">Pi Reviews</h3>
      <ul className="mt-1 space-y-2">
        {finding.piReviews.map((review) => (
          <li key={`${review.findingId}:${review.sourceId}`} className="text-xs text-zinc-300">
            <p>
              {review.verdict} · {detectorStreamLabel(review.sourceDetector)}{" "}
              <code>{review.sourceId}</code>
            </p>
            <p>
              Original finding <code>{review.findingId}</code> · {lineSpanLabel(review.span)}
              {" · reason "}
              <code>{piReviewReasonLabel(review.reason)}</code>
            </p>
            <p>
              Model <code>{review.provenance.modelId}</code> · revision{" "}
              <code>{review.provenance.modelRevision}</code> · contract{" "}
              <code>{review.provenance.contractVersion}</code> · detector{" "}
              <code>{review.provenance.detectorVersion}</code>
            </p>
          </li>
        ))}
      </ul>
    </div>
  );

const sortedTexts = (values: readonly string[]): readonly string[] =>
  [...values].sort((left, right) => left.localeCompare(right, "en"));

const findingSources = (
  finding: ViewerFinding,
): { readonly streams: readonly string[]; readonly engines: readonly string[] } => ({
  streams: sortedTexts(finding.detectors),
  engines: sortedTexts(finding.engines ?? []),
});

const DetailGrid = ({ finding }: { readonly finding: ViewerFinding }): React.JSX.Element => {
  const { streams, engines } = findingSources(finding);
  return (
    <dl className="mt-2 grid gap-x-4 gap-y-1 border-l-2 border-zinc-700 pl-3 sm:grid-cols-[auto_1fr]">
      <DetailRow label="Path" mono>
        {finding.paths.map((path) => (
          <code key={path}>{path}</code>
        ))}
      </DetailRow>
      <DetailRow label="Line">{findingSpanLabel(finding)}</DetailRow>
      <DetailRow label="Type">
        {findingKindLabel(finding.kind)} <code>({finding.kind})</code>
      </DetailRow>
      <DetailRow label="Severity">{finding.severity}</DetailRow>
      <DetailRow label="Streams">
        <SourceList items={streams} itemLabel={detectorStreamLabel} tagged />
      </DetailRow>
      <DetailRow label="Engines">
        <SourceList items={engines} itemLabel={findingEngineLabel} />
      </DetailRow>
      <DetailRow label="Confidence">{finding.confidence}</DetailRow>
      {finding.ruleId !== undefined && (
        <DetailRow label="Rule">
          <code>{finding.ruleId}</code>
        </DetailRow>
      )}
    </dl>
  );
};

export const FindingDetails = ({
  finding,
  excerptMode,
}: {
  readonly finding: ViewerFinding;
  readonly excerptMode: ExcerptMode;
}): React.JSX.Element => {
  const primaryPath = finding.paths[0] ?? "unknown file";
  return (
    <details className="mt-1 text-xs text-zinc-300">
      <summary
        aria-label={`Details for finding in ${primaryPath}`}
        tabIndex={0}
        className="inline-flex min-h-6 w-fit cursor-pointer items-center rounded-sm px-1 text-zinc-300 underline decoration-dotted underline-offset-2"
      >
        Details
      </summary>
      <DetailGrid finding={finding} />
      <PiReviews finding={finding} />
      <p className="mt-2 max-w-prose text-zinc-300">{guidance(finding, excerptMode)}</p>
    </details>
  );
};
