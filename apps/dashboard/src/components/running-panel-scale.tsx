/** Scale block of the live running panel: NightScale on the settled
 * files, the settled caption, ETA and the pending-job note. Split from
 * running-panel.tsx for the lint file budget. */

import type { ApiScanDetail, DoneDto, StopReason } from "../api/types.js";
import type { PanelState } from "../hooks/use-running-panel.js";
import type { EtaSample } from "../model/eta.js";
import { estimateEta } from "../model/eta.js";
import { formatCount, formatEta } from "../model/format.js";
import type { ToolsSummary } from "../model/tools-summary.js";
import { NightScale } from "./night-scale.js";

/** Remaining time: hidden once settled, stale, or a tool needs attention. */
export const liveEta = (
  feed: {
    readonly terminal: DoneDto | null;
    readonly etaSamples: readonly EtaSample[];
  },
  total: number,
  now: number,
  hide: boolean,
): number | null =>
  feed.terminal === null && !hide
    ? estimateEta(feed.etaSamples, total, now)
    : null;

/** ETA as plain text — the single live region below announces progress. */
const EtaLine = ({ remaining }: { readonly remaining: number | null }) =>
  remaining === null ? null : (
    <p className="mt-1 font-mono text-xs text-ink-2">{formatEta(remaining)}</p>
  );

/** Settled-files caption under the scale: the honest P1 denominator. */
const SettledLine = ({ summary }: { readonly summary: ToolsSummary }) => (
  <p className="mt-1 font-mono text-xs tabular-nums text-ink-2">
    settled {formatCount(summary.settled)} of {formatCount(summary.total)} ·
    checked by all{" "}
    {summary.checkedByAll === undefined
      ? "unavailable"
      : formatCount(summary.checkedByAll)}{" "}
    (unique files)
  </p>
);

/** Night scale wired from merged panel state. */
const ScanScale = ({
  scan,
  done,
  total,
  liveAt,
  status,
  stopReason,
  stoppedAt,
}: {
  readonly scan: ApiScanDetail;
  readonly done: number;
  readonly total: number;
  readonly liveAt: number;
  readonly status: ApiScanDetail["status"];
  readonly stopReason: StopReason | undefined;
  readonly stoppedAt: number | undefined;
}) => (
  <NightScale
    done={done}
    total={total}
    startedAt={scan.startedAt}
    status={status}
    now={new Date(liveAt)}
    {...(scan.request?.deadlineAt === undefined
      ? {}
      : { deadlineAt: scan.request.deadlineAt })}
    {...(stopReason === undefined ? {} : { stopReason })}
    {...(stoppedAt === undefined ? {} : { stoppedAt })}
  />
);

const PendingJobNote = ({
  show,
  pendingJobId,
}: {
  readonly show: boolean;
  readonly pendingJobId: number | undefined;
}) =>
  show ? (
    <p className="text-xs text-ink-2">
      starting add-stream job {pendingJobId}…
    </p>
  ) : null;

/** Scale, ETA and pending-job note above the summary row. */
export const ScaleBlock = ({
  scan,
  derived,
  summary,
  status,
  stoppedAt,
  liveText,
  pendingJobId,
  etaMs,
}: {
  readonly scan: ApiScanDetail;
  readonly derived: PanelState;
  readonly summary: ToolsSummary;
  readonly status: ApiScanDetail["status"];
  readonly stoppedAt: number | undefined;
  readonly liveText: string;
  readonly pendingJobId: number | undefined;
  readonly etaMs: number | null;
}) => (
  <>
    <div role="status" aria-live="polite" className="sr-only">
      {liveText}
    </div>
    <ScanScale
      scan={scan}
      done={summary.settled}
      total={summary.total}
      liveAt={derived.live?.at ?? scan.startedAt}
      status={status}
      stopReason={derived.stopReason}
      stoppedAt={stoppedAt}
    />
    <SettledLine summary={summary} />
    <EtaLine remaining={etaMs} />
    <PendingJobNote show={derived.showPendingJob} pendingJobId={pendingJobId} />
  </>
);
