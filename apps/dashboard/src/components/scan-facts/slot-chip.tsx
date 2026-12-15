import type { MouseEvent } from "react";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import type { QueueActive } from "../../api/types.js";
import { useScanProgress } from "../../hooks/use-scan-detail/use-scan-progress.js";
import { useSlotQueue } from "../../hooks/use-slot-queue/use-slot-queue.js";
import { formatPercent } from "../../model/file-adapter/format.js";

/** Busy-slot chip in the header: the active scan with its live percent
 * plus the waiting ticket count. A plain link (text, never colour alone);
 * below the `sm` breakpoint only the dot and the percent stay visible.
 * No live region of its own — announcements come from the scan views. */

const percentOf = (done: number, total: number): string | null =>
  total > 0 ? formatPercent(done, total) : null;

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
      onClick={openScan(active.scanId)}
      className="inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-[2px] px-2 py-1 text-xs text-ink hover:bg-surface"
    >
      <span aria-hidden="true">●</span>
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
