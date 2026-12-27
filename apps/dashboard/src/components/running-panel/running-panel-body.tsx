/** Body of the live running panel: severity summary with Stop, the
 * Tools panel and the phase log. Split from running-panel.tsx for the
 * lint file budget. */

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { ApiFileRow, ApiScanDetail, ProgressDto } from "../../api/types.js";
import type { PanelState } from "../../hooks/scan-detail/use-running-panel.js";
import type { StampedPhase } from "../../hooks/scan-detail/use-scan-progress.js";
import { activeRetry } from "../../model/progress/gate-lanes.js";
import type { ToolsSummary } from "../../model/progress/tools-summary.js";
import { GateLanes } from "../gate-lanes/gate-lanes.js";
import { PhaseLog } from "./phases/phase-log.js";
import { SummaryRow } from "./running-panel-summary.js";
import { ToolsPanel } from "./tools/tools-panel.js";

interface TailToolsProps {
  readonly perStream: ApiScanDetail["coverage"];
  readonly streamActivity: ProgressDto["streamActivity"];
  readonly now: number;
  readonly status: ApiScanDetail["status"];
  readonly mode: "sse" | "poll";
  readonly sinceAt: number;
  readonly selected: readonly string[];
  readonly ossTools?: readonly string[];
  readonly totalFiles: number;
  readonly liveTotal: number;
  readonly fileRows: readonly ApiFileRow[] | undefined;
  readonly gates: ApiScanDetail["gates"];
}

/** Tools panel wired from already-merged tail props. */
const TailTools = (props: TailToolsProps) => (
  <ToolsPanel
    perStream={props.perStream}
    gates={props.gates}
    selected={props.selected}
    now={props.now}
    status={props.status}
    sinceAt={props.sinceAt}
    totalFiles={props.totalFiles}
    liveTotal={props.liveTotal}
    {...(props.streamActivity === undefined ? {} : { streamActivity: props.streamActivity })}
    {...(props.fileRows === undefined ? {} : { fileRows: props.fileRows })}
    {...(props.ossTools === undefined ? {} : { ossTools: props.ossTools })}
    mode={props.mode}
  />
);

/** Tools plus the phase log under the summary row. */
const PanelTail = (props: TailToolsProps & { readonly phases: readonly StampedPhase[] }) => (
  <>
    <TailTools {...props} />
    <div className="mt-2">
      <PhaseLog phases={props.phases} />
    </div>
  </>
);

interface PanelBodyProps {
  readonly derived: PanelState;
  readonly summary: ToolsSummary;
  readonly scan: ApiScanDetail;
  readonly api: DashboardApi;
  readonly stopping: boolean;
  readonly stopError: Error | undefined;
  readonly onStop: () => void;
  readonly onJobStarted?: (jobId: number) => void;
  readonly streamActivity: ProgressDto["streamActivity"];
  readonly now: number;
  readonly status: ApiScanDetail["status"];
  readonly mode: "sse" | "poll";
  readonly phases: readonly StampedPhase[];
  readonly sinceAt: number;
  readonly fileRows: readonly ApiFileRow[] | undefined;
}

const tailPropsOf = (
  props: PanelBodyProps,
): TailToolsProps & { readonly phases: readonly StampedPhase[] } => ({
  perStream: props.derived.perStream,
  gates: props.derived.live?.gates ?? props.scan.gates,
  streamActivity: props.streamActivity,
  now: props.now,
  status: props.status,
  mode: props.mode,
  phases: props.phases,
  sinceAt: props.sinceAt,
  selected: props.scan.request?.streams ?? props.scan.streams,
  ...(props.scan.request?.ossTools === undefined ? {} : { ossTools: props.scan.request.ossTools }),
  totalFiles: props.derived.live?.files ?? props.scan.counts.files,
  liveTotal: props.derived.live?.files ?? props.derived.total,
  fileRows: props.fileRows,
});

/** Gates, summary and log under the scale. */
export const PanelBody = (props: PanelBodyProps): React.JSX.Element => {
  const { derived, summary, scan, api, stopping, stopError, onStop } = props;
  const gates = derived.live?.gates ?? scan.gates;
  return (
    <>
      <SummaryRow
        counts={scan.counts}
        perStream={activeRetry(gates) === undefined ? summary.perStream : scan.coverage}
        done={summary.settled}
        total={summary.total}
        stopping={stopping}
        stopError={stopError}
        onStop={onStop}
      />
      <PanelTail {...tailPropsOf(props)} />
      <GateLanes
        scanId={scan.id}
        status={props.status}
        {...(gates === undefined ? {} : { gates })}
        selected={scan.request?.streams ?? scan.streams}
        {...(props.streamActivity === undefined ? {} : { streamActivity: props.streamActivity })}
        now={props.now}
        sinceAt={props.sinceAt}
        api={api}
        {...(props.onJobStarted === undefined ? {} : { onJobStarted: props.onJobStarted })}
        {...(scan.interrupted === true ? { interrupted: true as const } : {})}
      />
    </>
  );
};
