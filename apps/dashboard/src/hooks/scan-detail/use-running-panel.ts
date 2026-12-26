/** Progress stream subscription + shared stop request + merged panel
 * state for the live running panel. Split from running-panel.tsx for the
 * lint file budget. */

import { useEffect, useEffectEvent, useMemo } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type {
  ApiFileRow,
  ApiScanDetail,
  DoneDto,
  ProgressDto,
  StopReason,
} from "../../api/types.js";
import { progressWords, useLiveText } from "../../components/running-panel/live-region.js";
import {
  scanSinceAt,
  summarizeTools,
  type ToolsSummary,
} from "../../model/progress/tools-summary.js";
import { hasLiveJob } from "../../model/scan/scan-status.js";
import { useNow } from "../common/use-now.js";
import type { StopRequest } from "./streams/use-stop-request.js";
import { useJobBaseline } from "./use-job-baseline.js";
import type { OpenStream } from "./use-scan-progress.js";
import { useScanProgress } from "./use-scan-progress.js";

type LiveProgress = ProgressDto;

interface RunningPanelDeps {
  readonly scan: ApiScanDetail;
  readonly api: DashboardApi;
  readonly stopRequest: StopRequest;
  readonly openStream?: OpenStream;
  readonly onTerminal?: () => void;
  readonly pendingJobId?: number;
}

const resolveStopReason = (
  terminal: DoneDto | null,
  scan: ApiScanDetail,
): StopReason | undefined => {
  if (terminal?.status === "stopped-deadline") {
    return "deadline";
  }
  if (terminal?.status === "stopped-manual") {
    return "manual";
  }
  return scan.stopReason;
};

const hasPendingJob = (
  pendingJobId: number | undefined,
  scan: ApiScanDetail,
  progress: ProgressDto | null,
): boolean => pendingJobId !== undefined && scan.activeJob === null && progress === null;

/** Fires `onTerminal` once the stream reports a terminal status. */
const useOnTerminal = (terminal: DoneDto | null, onTerminal: (() => void) | undefined): void => {
  const fireTerminal = useEffectEvent(() => {
    onTerminal?.();
  });
  useEffect(() => {
    if (terminal !== null) {
      fireTerminal();
    }
  }, [terminal]);
};

interface PanelDerivedInput {
  readonly scan: ApiScanDetail;
  readonly progress: LiveProgress | null;
  readonly terminal: DoneDto | null;
  readonly stopSent: boolean;
  readonly pendingJobId: number | undefined;
}

/** Panel inputs merged with live progress: live counters beat the snapshot. */
const panelDerived = ({ scan, progress, terminal, stopSent, pendingJobId }: PanelDerivedInput) => {
  const live = progress ?? scan.activeJob;
  return {
    live,
    done: live?.done ?? scan.progress.done,
    total: live?.total ?? scan.progress.total,
    perStream: live?.perStream ?? scan.coverage,
    stopping: stopSent || terminal !== null,
    stopReason: resolveStopReason(terminal, scan),
    showPendingJob: hasPendingJob(pendingJobId, scan, progress),
  };
};

export type PanelState = ReturnType<typeof panelDerived>;

interface PanelSummaryInput {
  readonly scan: ApiScanDetail;
  readonly derived: PanelState;
  readonly status: ApiScanDetail["status"];
  readonly phases: readonly { readonly name: string; readonly at: number }[];
  readonly now: number;
  readonly fileRows: readonly ApiFileRow[] | undefined;
  readonly jobSinceAt: number | undefined;
}

/** Tool lanes from merged counters: the scale, ETA gate and live text
 * share one summary so the panel never shows two truths. */
interface SummaryToolsInput {
  readonly scan: ApiScanDetail;
  readonly derived: PanelState;
  readonly status: ApiScanDetail["status"];
  readonly now: number;
  readonly sinceAt: number;
  readonly fileRows: readonly ApiFileRow[] | undefined;
}

const summaryToolsInput = ({
  scan,
  derived,
  status,
  now,
  sinceAt,
  fileRows,
}: SummaryToolsInput) => ({
  perStream: derived.perStream,
  checkedByAll: derived.live === null ? scan.checkedByAll : derived.live.checkedByAll,
  gates: derived.live?.gates ?? scan.gates,
  selected: scan.request?.streams ?? scan.streams,
  now,
  status,
  sinceAt,
  totalFiles: derived.live?.files ?? scan.counts.files,
  liveTotal: derived.live?.files ?? derived.total,
  ...(derived.live?.streamActivity === undefined
    ? {}
    : { streamActivity: derived.live.streamActivity }),
  ...(fileRows === undefined ? {} : { fileRows }),
});

const usePanelSummary = ({
  scan,
  derived,
  status,
  phases,
  now,
  fileRows,
  jobSinceAt,
}: PanelSummaryInput): { readonly summary: ToolsSummary; readonly sinceAt: number } => {
  const sinceAt = jobSinceAt ?? scanSinceAt(phases, scan.startedAt);
  const summary = useMemo(
    () => summarizeTools(summaryToolsInput({ scan, derived, status, now, sinceAt, fileRows })),
    [derived, scan, status, sinceAt, now, fileRows],
  );
  return { summary, sinceAt };
};

/** Tool alerts for the live region: each `stream: state` once. */
const laneAlerts = (summary: ToolsSummary): string => {
  const flagged = summary.lanes.filter(
    (lane) =>
      lane.status === "failed" || lane.status === "stalled" || lane.status === "done-with-errors",
  );
  return flagged.map((lane) => `, ${lane.stream} ${lane.word}`).join("");
};

/** Committed live text owns deduplication of the tool-state event key. */
const laneEventKey = (summary: ToolsSummary): string =>
  summary.lanes.map((lane) => `${lane.stream}:${lane.status}`).join(",");

export interface PanelModelProps extends RunningPanelDeps {
  readonly announcement?: string;
  readonly fileRows?: readonly ApiFileRow[];
  /** Keeps the panel live after a gate job starts (same as add-stream). */
  readonly onJobStarted?: (jobId: number) => void;
}

export interface PanelModel {
  readonly scan: ApiScanDetail;
  readonly feed: ReturnType<typeof useScanProgress>;
  readonly derived: PanelState;
  readonly onStop: () => void;
  readonly stopError: Error | undefined;
  readonly now: number;
  readonly status: ApiScanDetail["status"];
  readonly summary: ToolsSummary;
  readonly sinceAt: number;
  readonly liveText: string;
}

const panelStatus = (
  scan: ApiScanDetail,
  terminal: DoneDto | null,
  pendingJobId: number | undefined,
): ApiScanDetail["status"] =>
  terminal?.status ?? (hasLiveJob(scan) || pendingJobId !== undefined ? "running" : scan.status);

/** Whole view-model behind the live panel: feed, summary, live text. */
export const usePanelModel = (props: PanelModelProps): PanelModel => {
  const { scan, announcement = "", fileRows } = props;
  const { feed, derived, onStop, stopError } = useRunningPanel(props);
  // Ticking wall clock, not the last event: stall labels keep aging when
  // the stream goes quiet. ETA still comes from the progress samples.
  const now = useNow();
  const jobSinceAt = useJobBaseline(scan, props.pendingJobId, now);
  const status = panelStatus(scan, feed.terminal, props.pendingJobId);
  const { summary, sinceAt } = usePanelSummary({
    scan,
    derived,
    status,
    phases: feed.phases,
    now,
    fileRows,
    jobSinceAt,
  });
  const liveText = useLiveText({
    candidate: `${progressWords(summary.settled, summary.total)}, ${derived.stopping ? "stopping" : status}${laneAlerts(summary)}`,
    urgent: feed.terminal !== null || derived.stopping || stopError !== undefined,
    external: announcement,
    eventKey: laneEventKey(summary),
  });
  return { scan, feed, derived, onStop, stopError, now, status, summary, sinceAt, liveText };
};

/** Progress stream subscription + shared stop request + merged panel state. */
const useRunningPanel = ({
  scan,
  api,
  stopRequest,
  openStream,
  onTerminal,
  pendingJobId,
}: RunningPanelDeps) => {
  const feed = useScanProgress(scan.id, {
    api,
    ...(openStream === undefined ? {} : { openStream }),
  });
  useOnTerminal(feed.terminal, onTerminal);
  return {
    feed,
    derived: panelDerived({
      scan,
      progress: feed.progress,
      terminal: feed.terminal,
      stopSent: stopRequest.sent,
      pendingJobId,
    }),
    onStop: () => {
      stopRequest.stop("panel");
    },
    stopError: stopRequest.errorSource === "panel" ? stopRequest.error : undefined,
  };
};
