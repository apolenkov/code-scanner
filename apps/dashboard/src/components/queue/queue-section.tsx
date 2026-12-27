import { useCallback, useState } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { QueueActive, QueueItem, QueueSnapshot } from "../../api/types.js";
import { useResource } from "../../hooks/common/use-resource.js";
import type { NavMode } from "../../hooks/common/use-url-state.js";
import type { UrlState } from "../../model/url-state.js";

/** Queue block for the Projects view: the active scan plus waiting
 * tickets with positions and cancel. Tickets survive a closed page —
 * reopening Projects reads them back from `GET /api/queue`, and polls while open. */
const QUEUE_POLL_MS = 10_000;
const keepQueue = (snapshot: QueueSnapshot): QueueSnapshot => snapshot;

/** A modified or non-primary click belongs to the browser (new tab, new
 * window): only a plain left click becomes an in-app navigation. */
const isBrowserNavigation = (event: React.MouseEvent<HTMLAnchorElement>): boolean =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

export interface QueueResource {
  readonly snapshot: QueueSnapshot | undefined;
  readonly loading: boolean;
  readonly loadError: Error | undefined;
  readonly cancelling: string | null;
  readonly cancelError: string | null;
  readonly cancel: (ticketId: string) => Promise<void>;
}

export const useQueue = (api: DashboardApi): QueueResource => {
  const readQueue = useCallback(() => api.queue(), [api]);
  const snapshot = useResource(readQueue, keepQueue, QUEUE_POLL_MS);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const cancel = async (ticketId: string): Promise<void> => {
    if (cancelling !== null) {
      return;
    }
    setCancelling(ticketId);
    setCancelError(null);
    try {
      await api.cancelQueued(ticketId);
      snapshot.reload();
    } catch (error) {
      setCancelError(error instanceof Error ? error.message : "Could not cancel the scan");
    } finally {
      setCancelling(null);
    }
  };
  return {
    snapshot: snapshot.data,
    loading: snapshot.loading,
    loadError: snapshot.error ?? snapshot.refreshError,
    cancelling,
    cancelError,
    cancel,
  };
};

const ActiveRow = ({
  active,
  setUrl,
}: {
  readonly active: QueueActive;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => (
  <p className="text-xs text-ink-2">
    Active:{" "}
    <a
      href={`?scan=${encodeURIComponent(active.scanId)}`}
      onClick={(event) => {
        if (isBrowserNavigation(event)) {
          return;
        }
        event.preventDefault();
        setUrl({ scan: active.scanId }, "push");
      }}
      className="text-accent underline underline-offset-2"
    >
      {active.repoName}
    </a>{" "}
    <span className="font-mono">{active.targetDir}</span>
  </p>
);

const TicketRow = ({
  item,
  cancelling,
  onCancel,
}: {
  readonly item: QueueItem;
  readonly cancelling: boolean;
  readonly onCancel: () => void;
}) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
    <span className="font-mono text-ink-2">#{item.position}</span>
    <span className="text-ink">{item.repoName}</span>
    <span className="font-mono text-ink-2">{item.targetDir}</span>
    <button
      type="button"
      disabled={cancelling}
      onClick={onCancel}
      className="min-h-8 rounded-[2px] border border-control px-2 py-1 text-xs text-ink hover:bg-bg disabled:text-ink-2"
    >
      {cancelling ? "Cancelling…" : "Cancel"}
    </button>
  </li>
);

const QueuePending = ({ error }: { readonly error: Error | undefined }) =>
  error === undefined ? (
    <p className="py-2 text-xs text-ink-2">loading…</p>
  ) : (
    <p role="alert" className="py-2 text-xs text-sev-high">
      Could not load the queue.
    </p>
  );

const QueueContent = ({
  queue,
  setUrl,
}: {
  readonly queue: ReturnType<typeof useQueue>;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => {
  const snapshot = queue.snapshot;
  if (snapshot === undefined) return <QueuePending error={queue.loadError} />;
  return (
    <div className="mt-1 space-y-1">
      {snapshot.active !== null && <ActiveRow active={snapshot.active} setUrl={setUrl} />}
      {queue.cancelError !== null && (
        <p role="alert" className="text-xs text-sev-high">
          {queue.cancelError}
        </p>
      )}
      <TicketList queue={queue} />
      {queue.loadError !== undefined && (
        <p role="alert" className="text-xs text-sev-high">
          Could not refresh the queue. Showing the last known status.
        </p>
      )}
    </div>
  );
};

const TicketList = ({ queue }: { readonly queue: ReturnType<typeof useQueue> }) => {
  const snapshot = queue.snapshot;
  if (snapshot === undefined || snapshot.items.length === 0) {
    return <p className="py-1 text-xs text-ink-2">Nothing queued</p>;
  }
  return (
    <ul className="space-y-1">
      {snapshot.items.map((item) => (
        <TicketRow
          key={item.ticketId}
          item={item}
          cancelling={queue.cancelling === item.ticketId}
          onCancel={() => void queue.cancel(item.ticketId)}
        />
      ))}
    </ul>
  );
};

export const QueueSection = ({
  queue,
  setUrl,
}: {
  readonly queue: ReturnType<typeof useQueue>;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}): React.JSX.Element => (
  <section aria-label="Queue" className="mt-3 border border-rule px-3 py-2">
    <h2 className="text-sm text-ink">Queue</h2>
    <QueueContent queue={queue} setUrl={setUrl} />
  </section>
);
