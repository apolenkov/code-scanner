/** Tools panel: one row per selected stream in fixed order
 * (AGW, Pi, oss), state read from the stream counters. Retry/skip
 * controls arrive with the P3 gate contract — the reserved slot stays
 * empty until the server offers them. */

import type { PiGateSummary } from "@codescan/viewer";

import type { ApiFileRow, ApiScanDetail, ProgressDto } from "../api/types.js";
import { formatClock, formatCount } from "../model/format.js";
import {
  summarizeTools,
  type ToolLane,
  type ToolsSummary,
} from "../model/tools-summary.js";
import { OssSubtools } from "./tools-oss-subtools.js";

interface ToolsPanelProps {
  readonly perStream: ApiScanDetail["coverage"];
  readonly selected: readonly string[];
  readonly ossTools?: readonly string[];
  readonly now: number;
  readonly status: ApiScanDetail["status"];
  readonly sinceAt: number;
  readonly totalFiles: number;
  readonly liveTotal?: number;
  readonly streamActivity?: ProgressDto["streamActivity"];
  readonly fileRows?: readonly ApiFileRow[];
  readonly piGate?: PiGateSummary;
  readonly gates?: ApiScanDetail["gates"];
  readonly mode: "sse" | "poll";
}

const ERROR_TONE = "text-sev-medium";

const LANE_GLYPH_CLASSES: Readonly<Record<ToolLane["status"], string>> = {
  waiting: "text-ink-2",
  running: "text-run",
  stalled: "text-run",
  done: "text-ok",
  failed: ERROR_TONE,
  "done-with-errors": ERROR_TONE,
  "stopped-short": ERROR_TONE,
};

const SKIPPED_HATCH =
  "bg-[repeating-linear-gradient(45deg,var(--ink-2)_0_2px,transparent_2px_5px)]";
const ERROR_HATCH =
  "bg-[repeating-linear-gradient(-45deg,var(--sev-medium)_0_2px,transparent_2px_5px)]";

const LaneBar = ({ lane }: { readonly lane: ToolLane }) => {
  if (lane.settled === 0) {
    return null;
  }
  return (
    <span
      role="img"
      aria-label={`${lane.stream}: ${formatCount(lane.checked)} checked, ${formatCount(lane.skipped)} skipped, ${formatCount(lane.errors)} errors`}
      className="flex h-2 w-full overflow-hidden rounded-full border border-rule"
    >
      {lane.checked > 0 && (
        <span style={{ flexGrow: lane.checked }} className="basis-0 bg-ok" />
      )}
      {lane.skipped > 0 && (
        <span
          style={{ flexGrow: lane.skipped }}
          className={`min-w-[2px] basis-0 ${SKIPPED_HATCH}`}
        />
      )}
      {lane.errors > 0 && (
        <span
          style={{ flexGrow: lane.errors }}
          className={`min-w-[2px] basis-0 ${ERROR_HATCH}`}
        />
      )}
    </span>
  );
};

const LaneActivity = ({ lane }: { readonly lane: ToolLane }) => {
  if (lane.idleMinutes !== undefined) {
    return (
      <span className="text-ink-2">no result for {lane.idleMinutes} min</span>
    );
  }
  if (lane.lastActivity !== undefined) {
    return (
      <span className="text-ink-2">
        last result {formatClock(lane.lastActivity)}
      </span>
    );
  }
  if (lane.status === "waiting") {
    return <span className="text-ink-2">waiting for the first result</span>;
  }
  return null;
};

const ClassifierGateNote = ({ piGate }: { readonly piGate: PiGateSummary }) => (
  <p className="text-ink-2">
    Classifier gate: {piGate.status.enabled ? "on" : "off"} (
    {piGate.status.reason}, from scan summary)
  </p>
);

const LaneFooter = ({
  lane,
  piGate,
  ossTools,
  fileRows,
}: {
  readonly lane: ToolLane;
  readonly piGate?: PiGateSummary;
  readonly ossTools?: readonly string[];
  readonly fileRows?: readonly ApiFileRow[];
}) => (
  <>
    {lane.reason !== undefined && (
      <p className="text-xs text-ink">{lane.reason}</p>
    )}
    {lane.stream === "pi" && piGate !== undefined && (
      <ClassifierGateNote piGate={piGate} />
    )}
    {lane.stream === "oss" && (
      <OssSubtools
        lane={lane}
        {...(ossTools === undefined ? {} : { ossTools })}
        {...(fileRows === undefined ? {} : { fileRows })}
      />
    )}
    <span className="sr-only">retry and skip controls will appear here</span>
  </>
);

const ToolRow = ({
  lane,
  piGate,
  ossTools,
  fileRows,
}: {
  readonly lane: ToolLane;
  readonly piGate?: PiGateSummary;
  readonly ossTools?: readonly string[];
  readonly fileRows?: readonly ApiFileRow[];
}) => (
  <li className="space-y-1 py-1">
    <p className="inline-flex items-center gap-1 text-ink">
      <span aria-hidden="true" className={LANE_GLYPH_CLASSES[lane.status]}>
        {lane.glyph}
      </span>
      {lane.stream} · {lane.word}
    </p>
    <LaneBar lane={lane} />
    <p className="tabular-nums text-ink-2">
      ✓{formatCount(lane.checked)} ⊘{formatCount(lane.skipped)} !
      {formatCount(lane.errors)} · settled {formatCount(lane.settled)} of{" "}
      {formatCount(lane.total)} · {formatCount(lane.remaining)} left
    </p>
    <p>
      <LaneActivity lane={lane} />
    </p>
    <LaneFooter
      lane={lane}
      {...(piGate === undefined ? {} : { piGate })}
      {...(ossTools === undefined ? {} : { ossTools })}
      {...(fileRows === undefined ? {} : { fileRows })}
    />
  </li>
);

const summaryOf = (props: ToolsPanelProps): ToolsSummary =>
  summarizeTools({
    perStream: props.perStream,
    gates: props.gates,
    selected: props.selected,
    now: props.now,
    status: props.status,
    sinceAt: props.sinceAt,
    totalFiles: props.totalFiles,
    ...(props.liveTotal === undefined ? {} : { liveTotal: props.liveTotal }),
    ...(props.streamActivity === undefined
      ? {}
      : { streamActivity: props.streamActivity }),
    ...(props.fileRows === undefined ? {} : { fileRows: props.fileRows }),
  });

export const ToolsPanel = (props: ToolsPanelProps) => {
  const summary = summaryOf(props);
  return (
    <section aria-label="tools" className="mt-2 font-mono text-xs">
      <h2 className="text-[15px] text-ink">Tools</h2>
      <ul aria-label="tool states" className="mt-1 space-y-2">
        {summary.lanes.map((lane) => (
          <ToolRow
            key={lane.stream}
            lane={lane}
            {...(props.piGate === undefined || lane.stream !== "pi"
              ? {}
              : { piGate: props.piGate })}
            {...(props.ossTools === undefined
              ? {}
              : { ossTools: props.ossTools })}
            {...(props.fileRows === undefined
              ? {}
              : { fileRows: props.fileRows })}
          />
        ))}
      </ul>
      <p className="mt-1 text-ink-2">
        live via {props.mode === "sse" ? "stream" : "poll"}
      </p>
    </section>
  );
};
