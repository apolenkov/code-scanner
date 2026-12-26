import type { MouseEvent } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { QueueActive } from "../../api/types.js";
import { useSlotQueue } from "../../hooks/scan-detail/streams/use-slot-queue.js";
import { useScanProgress } from "../../hooks/scan-detail/use-scan-progress.js";
import { formatPercent } from "../../model/format.js";

/** Busy-slot chip in the header: the active scan with its live percent
 * plus the waiting ticket count. A plain link (text, never colour alone);
 * below the `sm` breakpoint only the dot and the percent stay visible.
 * No live region of its own — announcements come from the scan views. */

const percentOf = (done: number, total: number): string | null =>
  total > 0 ? formatPercent(done, total) : null;

const slotLabel = (repo: string, percent: string | null, queued: number): string => {
  const progressLabel = percent === null ? "" : ` ${percent}`;
  const queueLabel = queued > 0 ? ` · ${String(queued)} queued` : "";
  return `Running: ${repo}${progressLabel}${queueLabel}`;
};

const ChipLink = ({
  api,
  active,
  queued,
  openScan,
}: {
  readonly api: DashboardApi;
  readonly active: QueueActive;
  readonly queued: number;
  readonly openScan: (scanId: string) => (event: MouseEvent<HTMLAnchorElement>) => void;
}) => {
  const { progress } = useScanProgress(active.scanId, { api });
  const percent = progress === null ? null : percentOf(progress.done, progress.total);
  return (
    <a
      href={`?scan=${encodeURIComponent(active.scanId)}`}
      aria-label={slotLabel(active.repoName, percent, queued)}
      onClick={openScan(active.scanId)}
      className="inline-flex min-h-8 items-center justify-center gap-1 whitespace-nowrap rounded-[2px] sm:px-2 py-1 text-xs text-ink hover:bg-surface"
    >
      <span aria-hidden="true" className="text-run">
        ●
      </span>
      <span className="hidden sm:inline"> {active.repoName}</span>
      {percent !== null && <span> {percent}</span>}
      {queued > 0 && <span className="hidden sm:inline"> · {queued} queued</span>}
    </a>
  );
};

export const SlotChip = ({
  api,
  openScan,
}: {
  readonly api: DashboardApi;
  readonly openScan: (scanId: string) => (event: MouseEvent<HTMLAnchorElement>) => void;
}): React.JSX.Element | null => {
  const snapshot = useSlotQueue(api);
  const active = snapshot?.active ?? null;
  if (active === null) {
    return null;
  }
  return (
    <ChipLink api={api} active={active} queued={snapshot?.items.length ?? 0} openScan={openScan} />
  );
};
