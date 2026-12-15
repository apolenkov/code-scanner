/** Severity buckets plus the unchecked remainder, in one skim line. */

import type { ApiScanDetail } from "../../api/types.js";
import { formatCount, pluralize } from "../../model/file-adapter/format.js";
import { SeverityCounts } from "../scan-facts/scan-facts.js";

const streamErrorTotal = (
  perStream: ApiScanDetail["coverage"],
  pick: "errors" | "skipped",
): number => Object.values(perStream).reduce((sum, coverage) => sum + coverage[pick], 0);

export const RunSummary = ({
  counts,
  perStream,
  done,
  total,
}: {
  readonly counts: ApiScanDetail["counts"];
  readonly perStream: ApiScanDetail["coverage"];
  readonly done: number;
  readonly total: number;
}): React.JSX.Element => (
  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
    <SeverityCounts counts={counts} />
    <span className="font-mono tabular-nums text-ink-2">
      !{formatCount(streamErrorTotal(perStream, "errors"))} errors · ⊘
      {formatCount(streamErrorTotal(perStream, "skipped"))} skipped ·{" "}
      {pluralize(Math.max(0, total - done), "file")} not yet checked
    </span>
  </p>
);
