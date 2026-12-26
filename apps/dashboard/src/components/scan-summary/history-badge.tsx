import { createContext, type ReactElement, useCallback, useContext } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { ApiScanSummary, GateDto } from "../../api/types.js";
import { useResource } from "../../hooks/common/use-resource.js";
import { resolveRunOutcome } from "../../model/progress/run/run-outcome.js";
import { OutcomeBadge, StatusBadge } from "./badges.js";

export const ReadScan = createContext<DashboardApi["scan"] | undefined>(undefined);

const summaryOutcome = (scan: ApiScanSummary, gates?: Readonly<Record<string, GateDto>>) =>
  resolveRunOutcome({
    status: scan.status,
    coverage: scan.coverage ?? {},
    totalFiles: scan.counts.files,
    selected: scan.streams,
    ...(gates === undefined ? {} : { gates }),
    ...(scan.stopReason === undefined ? {} : { stopReason: scan.stopReason }),
    ...(scan.interrupted === true ? { interrupted: true } : {}),
  });

interface DetailBadgeProps {
  readonly scan: ApiScanSummary;
  readonly read: DashboardApi["scan"];
}

const DetailBadge = ({ scan, read }: DetailBadgeProps) => {
  const load = useCallback(() => read(scan.id), [read, scan.id]);
  const detail = useResource(load);
  if (detail.data === undefined) {
    return (
      <span className="text-xs text-ink-2">
        {detail.loading ? "Checking coverage…" : "Coverage unavailable"}
      </span>
    );
  }
  return <OutcomeBadge outcome={summaryOutcome(detail.data, detail.data.gates)} />;
};

export const HistoryBadge = ({ scan }: { readonly scan: ApiScanSummary }): ReactElement => {
  const read = useContext(ReadScan);
  if (scan.coverage === undefined) {
    return <StatusBadge status={scan.status} interrupted={scan.interrupted === true} />;
  }
  // Summary counters cannot distinguish file exclusions from a skipped gate.
  // Only ambiguous successful rows need the detail route.
  const outcome = summaryOutcome(scan);
  if (
    read !== undefined &&
    outcome.kind === "completed" &&
    Object.values(scan.coverage).some((stream) => stream.skipped > 0)
  ) {
    return <DetailBadge scan={scan} read={read} />;
  }
  return <OutcomeBadge outcome={outcome} />;
};
