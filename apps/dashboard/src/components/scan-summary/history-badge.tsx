import type { ReactElement } from "react";

import type { ApiScanSummary } from "../../api/types.js";
import { resolveRunOutcome } from "../../model/progress/run/run-outcome.js";
import { OutcomeBadge, StatusBadge } from "./badges.js";

export const HistoryBadge = ({ scan }: { readonly scan: ApiScanSummary }): ReactElement => {
  if (scan.outcome !== undefined) return <OutcomeBadge outcome={scan.outcome} />;
  if (scan.coverage === undefined)
    return <StatusBadge status={scan.status} interrupted={scan.interrupted === true} />;
  const outcome = resolveRunOutcome({
    status: scan.status,
    legacySummary: true,
    coverage: scan.coverage,
    totalFiles: scan.counts.files,
    selected: scan.streams,
    interrupted: scan.interrupted === true,
  });
  return <OutcomeBadge outcome={outcome} />;
};
