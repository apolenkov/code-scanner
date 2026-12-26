/** Scale block of the live running panel: NightScale on the settled
 * files, the settled caption, ETA and the pending-job note. Split from
 * running-panel.tsx for the lint file budget. */

import type { ApiScanDetail, DoneDto, StopReason } from "../../api/types.js";
import type { PanelState } from "../../hooks/scan-detail/use-running-panel.js";
import { formatCount, formatEta } from "../../model/format.js";
import type { EtaSample } from "../../model/progress/run/eta.js";
import { estimateEta } from "../../model/progress/run/eta.js";
import type { ToolsSummary } from "../../model/progress/tools-summary.js";
import { NightScale } from "./phases/night-scale.js";

/** Remaining time: hidden once settled, stale, or a tool needs attention. */
interface LiveEtaInput {
  readonly feed: {
    readonly terminal: DoneDto | null;
    readonly etaSamples: readonly EtaSample[];
  };
  readonly total: number;
  readonly now: number;
  readonly hide: boolean;
}

export const liveEta = ({ feed, total, now, hide }: LiveEtaInput): number | null =>
  feed.terminal === null && !hide ? estimateEta(feed.etaSamples, total, now) : null;

/** ETA as plain text — the single live region below announces progress. */
const EtaLine = ({ remaining }: { readonly remaining: number | null }) =>
  remaining === null ? null : (
    <p className="mt-1 font-mono text-xs text-ink-2">{formatEta(remaining)}</p>
  );

/** Settled-files caption under the scale: the honest denominator. */
const SettledLine = ({ summary }: { readonly summary: ToolsSummary }) => (
  <p className="mt-1 font-mono text-xs tabular-nums text-ink-2">
    settled {formatCount(summary.settled)} of {formatCount(summary.total)} · checked by all{" "}
    {summary.checkedByAll === undefined ? "unavailable" : formatCount(summary.checkedByAll)} (unique{" "}
    {summary.checkedByAll === 1 ? "file" : "files"})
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
    {...(scan.request?.deadlineAt === undefined ? {} : { deadlineAt: scan.request.deadlineAt })}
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
}) => (show ? <p className="text-xs text-ink-2">starting add-stream job {pendingJobId}…</p> : null);

interface ScaleBlockProps {
  readonly scan: ApiScanDetail;
  readonly derived: PanelState;
  readonly summary: ToolsSummary;
  readonly status: ApiScanDetail["status"];
  readonly stoppedAt: number | undefined;
  readonly liveText: string;
  readonly pendingJobId: number | undefined;
  readonly etaMs: number | null;
}

/** Scale, ETA and pending-job note above the summary row. */
export const ScaleBlock = (props: ScaleBlockProps): React.JSX.Element => (
  <>
    <div role="status" aria-live="polite" className="sr-only">
      {props.liveText}
    </div>
    <ScanScale
      scan={props.scan}
      done={props.summary.settled}
      total={props.summary.total}
      liveAt={props.derived.live?.at ?? props.scan.startedAt}
      status={props.status}
      stopReason={props.derived.stopReason}
      stoppedAt={props.stoppedAt}
    />
    <SettledLine summary={props.summary} />
    <EtaLine remaining={props.etaMs} />
    <PendingJobNote show={props.derived.showPendingJob} pendingJobId={props.pendingJobId} />
  </>
);
