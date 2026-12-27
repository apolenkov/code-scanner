import { SeverityBadge, StreamTag } from "@codescan/viewer";

import type { ApiFileRow, ScanCounts } from "../../api/types.js";
import { formatCount, pluralize } from "../../model/format.js";

/** Structured scan facts shared by history rows and the detail header:
 * engine tags, severity counts as badges, flagged-file ratio. */

const SEVERITIES = ["high", "medium", "low"] as const;

export const EngineTags = ({
  streams,
}: {
  readonly streams: readonly string[];
}): React.JSX.Element => (
  <span className="inline-flex flex-wrap items-center gap-1">
    {streams.map((stream) => (
      <StreamTag key={stream} stream={stream} />
    ))}
  </span>
);

export const SeverityCounts = ({ counts }: { readonly counts: ScanCounts }): React.JSX.Element => {
  if (counts.findings === 0) {
    return <span className="text-ink-2">No findings</span>;
  }
  const by = counts.bySeverity;
  // A summary whose severity buckets are all zero still reports findings:
  // rendering only the buckets would show an empty cell and lose the count.
  const buckets =
    by === undefined
      ? []
      : SEVERITIES.filter((severity) => by[severity] > 0).map((severity) => ({
          severity,
          count: by[severity],
        }));
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      {buckets.length === 0 ? (
        <span className="text-ink">{pluralize(counts.findings, "finding")}</span>
      ) : (
        buckets.map(({ severity, count }) => (
          <span key={severity} className="inline-flex items-center gap-1">
            <SeverityBadge severity={severity} />
            <span className="font-mono text-ink">{formatCount(count)}</span>
          </span>
        ))
      )}
    </span>
  );
};

export const FlaggedRatio = ({ counts }: { readonly counts: ScanCounts }): React.JSX.Element => (
  <span className="font-mono text-ink-2">
    {formatCount(counts.flagged)}/{pluralize(counts.files, "file")} flagged
  </span>
);

// A truncated catalogue cannot establish totals for the entire scan.
export const FileTotals = ({
  rows,
  total,
}: {
  readonly rows: readonly ApiFileRow[] | undefined;
  readonly total: number;
}): React.JSX.Element | null => {
  if (rows?.length !== total || total === 0) return null;
  const count = (verdict: ApiFileRow["verdict"]) =>
    rows.filter((row) => row.verdict === verdict).length;
  return (
    <p className="font-mono text-xs tabular-nums text-ink-2">
      Files · {formatCount(count("clean"))} clean · {formatCount(count("skipped"))} skipped ·{" "}
      {pluralize(count("error"), "error")} · {formatCount(count("flagged"))} flagged
    </p>
  );
};
