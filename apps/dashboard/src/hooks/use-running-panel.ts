/** Progress stream subscription + shared stop request + merged panel
 * state for the live running panel. Split from running-panel.tsx for the
 * lint file budget. */

import { useEffect, useMemo, useRef } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";
import type {
  ApiFileRow,
  ApiScanDetail,
  DoneDto,
  ProgressDto,
  StopReason,
} from "../api/types.js";
import { progressWords, useLiveText } from "../components/live-region.js";
import { useJobBaseline } from "../hooks/use-job-baseline.js";
import { useNow } from "../hooks/use-now.js";
import type { OpenStream } from "../hooks/use-scan-progress.js";
import { useScanProgress } from "../hooks/use-scan-progress.js";
import type { StopRequest } from "../hooks/use-stop-request.js";
import {
  scanSinceAt,
  summarizeTools,
  type ToolsSummary,
} from "../model/tools-summary.js";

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
): boolean =>
  pendingJobId !== undefined && scan.activeJob === null && progress === null;

/** Fires `onTerminal` once the stream reports a terminal status — latest
 * callback via ref so the effect doesn't resubscribe on each render. */
const useOnTerminal = (
  terminal: DoneDto | null,
  onTerminal: (() => void) | undefined,
): void => {
  const onTerminalRef = useRef(onTerminal);
  useEffect(() => {
    onTerminalRef.current = onTerminal;
  }, [onTerminal]);
  useEffect(() => {
    if (terminal !== null) {
      onTerminalRef.current?.();
    }
  }, [terminal]);
};

/** Panel inputs merged with live progress: live counters beat the snapshot. */
const panelDerived = (
  scan: ApiScanDetail,
  progress: LiveProgress | null,
  terminal: DoneDto | null,
  stopSent: boolean,
  pendingJobId: number | undefined,
) => {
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

/** Tool lanes from merged counters: the scale, ETA gate and live text
 * share one summary so the panel never shows two truths. */
const usePanelSummary = (
  scan: ApiScanDetail,
  derived: PanelState,
  status: ApiScanDetail["status"],
  phases: readonly { readonly name: string; readonly at: number }[],
  now: number,
  fileRows: readonly ApiFileRow[] | undefined,
  jobSinceAt: number | undefined,
): { readonly summary: ToolsSummary; readonly sinceAt: number } => {
  const sinceAt = jobSinceAt ?? scanSinceAt(phases, scan.startedAt);
  const summary = useMemo(
    () =>
      summarizeTools({
        perStream: derived.perStream,
        checkedByAll:
          derived.live === null ? scan.checkedByAll : derived.live.checkedByAll,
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
      }),
    [derived, scan, status, sinceAt, now, fileRows],
  );
  return { summary, sinceAt };
};

/** Tool alerts for the live region: each `stream: state` once. */
const laneAlerts = (summary: ToolsSummary): string => {
  const flagged = summary.lanes.filter(
    (lane) =>
      lane.status === "failed" ||
      lane.status === "stalled" ||
      lane.status === "done-with-errors",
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

/** Whole view-model behind the live panel: feed, summary, live text. */
export const usePanelModel = (props: PanelModelProps) => {
  const { scan, announcement = "", fileRows } = props;
  const { feed, derived, onStop, stopError } = useRunningPanel(props);
  // Ticking wall clock, not the last event: stall labels keep aging when
  // the stream goes quiet. ETA still comes from the progress samples.
  const now = useNow();
  const jobSinceAt = useJobBaseline(scan, props.pendingJobId, now);
  const status =
    feed.terminal?.status ??
    (scan.activeJob !== null || props.pendingJobId !== undefined
      ? "running"
      : scan.status);
  const { summary, sinceAt } = usePanelSummary(
    scan,
    derived,
    status,
    feed.phases,
    now,
    fileRows,
    jobSinceAt,
  );
  return {
    scan,
    feed,
    derived,
    onStop,
    stopError,
    now,
    status,
    summary,
    sinceAt,
    liveText: useLiveText(
      `${progressWords(summary.settled, summary.total)}, ${derived.stopping ? "stopping" : status}${laneAlerts(summary)}`,
      feed.terminal !== null || derived.stopping || stopError !== undefined,
      announcement,
      laneEventKey(summary),
    ),
  };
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
    derived: panelDerived(
      scan,
      feed.progress,
      feed.terminal,
      stopRequest.sent,
      pendingJobId,
    ),
    onStop: () => stopRequest.stop("panel"),
    stopError:
      stopRequest.errorSource === "panel" ? stopRequest.error : undefined,
  };
};
