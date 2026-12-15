import type { MouseEvent } from "react";

import type { ApiScanSummary } from "../../api/types.js";
import {
  formatClockSec,
  formatDayTime,
  formatPercent,
  formatShortCommit,
} from "../../model/file-adapter/format.js";
import { resolveRunOutcome } from "../../model/gate-lanes/run-outcome.js";
import { isResumableStatus } from "../../model/scan-request/scan-status.js";
import { OutcomeBadge, StatusBadge } from "../add-stream/badges.js";
import { CopyPath } from "../copy-path/copy-path.js";
import { EngineTags, FlaggedRatio, SeverityCounts } from "./scan-facts.js";
import { ScanPagination } from "./scan-pagination.js";

/** Scan history rows + infinite scroll: an IntersectionObserver sentinel at
 * the list end requests the next page (offset pagination, brief §2). */

interface ScanListProps {
  readonly scans: readonly ApiScanSummary[];
  readonly hasMore: boolean;
  readonly loadingMore?: boolean;
  readonly onLoadMore: () => void;
  readonly onOpen: (scanId: string) => void;
  readonly onResume?: (scanId: string) => void;
  /** Set while a repo filter is active: an empty list then means no match. */
  readonly onClearFilter?: () => void;
}

const timeLabel = (scan: ApiScanSummary): string => formatDayTime(scan.startedAt);

interface OrderState {
  readonly totals: Readonly<Record<string, number>>;
  readonly seen: Readonly<Record<string, number>>;
  readonly orders: ReadonlyMap<string, number | null>;
}

/** Order among rows with the same target, null when the target is unique. */
const orderByTarget = (scans: readonly ApiScanSummary[]): ReadonlyMap<string, number | null> => {
  const totals = scans.reduce<Readonly<Record<string, number>>>(
    (counts, scan) => ({
      ...counts,
      [scan.targetDir]: (counts[scan.targetDir] ?? 0) + 1,
    }),
    {},
  );
  const result = scans.reduce<OrderState>(
    (state, scan) => {
      if ((state.totals[scan.targetDir] ?? 0) <= 1) {
        return {
          ...state,
          orders: new Map([...state.orders, [scan.id, null]]),
        };
      }
      const next = (state.seen[scan.targetDir] ?? 0) + 1;
      return {
        totals: state.totals,
        seen: { ...state.seen, [scan.targetDir]: next },
        orders: new Map([...state.orders, [scan.id, next]]),
      };
    },
    { totals, seen: {}, orders: new Map() },
  );
  return result.orders;
};

const ScanIdentity = ({
  scan,
  order,
}: {
  readonly scan: ApiScanSummary;
  readonly order: number | null;
}) => {
  const short = formatShortCommit(scan.head);
  return (
    <span className="font-mono text-xs text-ink-2">
      {formatClockSec(scan.startedAt)}
      {short !== null && <> · {short}</>}
      {order !== null && <> · #{order}</>}
    </span>
  );
};

const HistoryBadge = ({ scan }: { readonly scan: ApiScanSummary }) => {
  if (scan.coverage === undefined) {
    return (
      <StatusBadge
        status={scan.status}
        {...(scan.interrupted === true ? { interrupted: true } : {})}
      />
    );
  }
  const outcome = resolveRunOutcome({
    status: scan.status,
    coverage: scan.coverage,
    totalFiles: scan.counts.files,
    selected: scan.streams,
    ...(scan.stopReason === undefined ? {} : { stopReason: scan.stopReason }),
    ...(scan.interrupted === true ? { interrupted: true as const } : {}),
  });
  return <OutcomeBadge outcome={outcome} />;
};

interface ScanLinkProps {
  readonly scan: ApiScanSummary;
  readonly order: number | null;
  readonly onOpen: (scanId: string) => void;
}

const ScanLink = ({ scan, order, onOpen }: ScanLinkProps) => (
  <a
    href={`?scan=${encodeURIComponent(scan.id)}`}
    onClick={(event) => {
      if (isBrowserNavigation(event)) {
        return;
      }
      event.preventDefault();
      onOpen(scan.id);
    }}
    className="block min-w-0 flex-1 space-y-1.5 py-1 hover:bg-surface"
  >
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-sm text-ink">{scan.repoName}</span>
      <ScanIdentity scan={scan} order={order} />
      <span className="font-mono text-xs text-ink-2">{scan.targetDir}</span>
      <HistoryBadge scan={scan} />
      <span className="font-mono text-xs text-ink-2">
        {timeLabel(scan)} · {formatPercent(scan.progress.done, scan.progress.total)}
      </span>
    </span>
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      <EngineTags streams={scan.streams} />
      <SeverityCounts counts={scan.counts} />
      <FlaggedRatio counts={scan.counts} />
    </span>
  </a>
);

/** A modified or non-primary click belongs to the browser (new tab, new
 * window): only a plain left click becomes an in-app navigation. */
const isBrowserNavigation = (event: MouseEvent<HTMLAnchorElement>): boolean =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

const ScanRow = ({
  scan,
  order,
  onOpen,
  onResume,
}: {
  readonly scan: ApiScanSummary;
  readonly order: number | null;
  readonly onOpen: (scanId: string) => void;
  readonly onResume?: (scanId: string) => void;
}) => (
  <li className="flex items-center gap-3 border-b border-rule px-1 py-2">
    <ScanLink scan={scan} order={order} onOpen={onOpen} />
    <CopyPath path={scan.targetDir} />
    {(isResumableStatus(scan.status) || scan.interrupted === true) && onResume !== undefined && (
      <button
        type="button"
        onClick={() => onResume(scan.id)}
        aria-label={`Resume scan ${scan.repoName} ${timeLabel(scan)}`}
        className="min-h-8 rounded-[2px] border border-control px-2 py-1 text-xs text-ink hover:bg-surface"
      >
        Resume scan
      </button>
    )}
  </li>
);

const EmptyState = ({ onClearFilter }: { readonly onClearFilter: (() => void) | undefined }) =>
  onClearFilter === undefined ? (
    <p className="py-8 text-sm text-ink-2">
      No scans yet. Run your first night scan with New scan.
    </p>
  ) : (
    <p className="py-8 text-sm text-ink-2">
      No scans for this repo.{" "}
      <button
        type="button"
        className="underline underline-offset-2 hover:text-ink"
        onClick={onClearFilter}
      >
        Clear filter
      </button>
    </p>
  );

export const ScanList = ({
  scans,
  hasMore,
  loadingMore = false,
  onLoadMore,
  onOpen,
  onResume,
  onClearFilter,
}: ScanListProps): React.JSX.Element => {
  const orders = orderByTarget(scans);

  return (
    <section aria-label="scan history">
      <ul>
        {scans.map((scan) => (
          <ScanRow
            key={scan.id}
            scan={scan}
            order={orders.get(scan.id) ?? null}
            onOpen={onOpen}
            {...(onResume === undefined ? {} : { onResume })}
          />
        ))}
      </ul>
      {scans.length === 0 && <EmptyState onClearFilter={onClearFilter} />}
      <ScanPagination hasMore={hasMore} loading={loadingMore} onLoadMore={onLoadMore} />
    </section>
  );
};
