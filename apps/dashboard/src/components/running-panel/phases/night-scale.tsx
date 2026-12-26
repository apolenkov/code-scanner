import type { ScanStatus, StopReason } from "../../../api/types.js";
import { formatClock, formatCount, formatPercent, pluralize } from "../../../model/format.js";

/** The night scale — the primary visual progress indicator. The progress bar is a
 * time axis: left edge = scan start, right edge = the deadline or an open
 * "now"; fill = share of files processed; an amber tick marks the deadline, a
 * thin ink-2 tick marks the current time. Everything encoded by position is
 * duplicated in text for screen readers and skim reading. */

const PERCENT_BASE = 100;

interface NightScaleSegment {
  readonly from: number;
  readonly to: number;
}

interface NightScaleProps {
  readonly done: number;
  readonly total: number;
  readonly startedAt: number;
  readonly deadlineAt?: string;
  readonly stoppedAt?: number;
  readonly stopReason?: StopReason;
  readonly status: ScanStatus;
  /** Resume windows — earlier nights render as dimmer spans on the axis. */
  readonly segments?: readonly NightScaleSegment[];
  readonly now?: Date;
}

/** Everything the scale renders, pre-computed: axis bounds, tick positions
 * as percents, the status label. The render components stay declarative. */
interface Scale {
  readonly done: number;
  readonly total: number;
  readonly startedAt: number;
  readonly deadlineAt: string | undefined;
  readonly now: Date;
  readonly endMs: number;
  readonly fillPercent: number;
  readonly deadlinePercent: number | null;
  readonly nowPercent: number | null;
  readonly stopped: boolean;
  readonly hasDeadline: boolean;
  readonly statusLabel: string;
  readonly segments: readonly NightScaleSegment[] | undefined;
}

const clamp01 = (ratio: number): number => Math.min(1, Math.max(0, ratio));

const timePosition = (at: number, start: number, end: number): number | null =>
  end <= start ? null : clamp01((at - start) / (end - start)) * PERCENT_BASE;

const isStopped = (status: ScanStatus): boolean => status !== "running";

/** A deadline that does not parse is treated as absent: `Intl.format` throws
 * a RangeError on an Invalid Date and would crash the render instead of
 * degrading. */
const deadlineMs = (deadlineAt: string | undefined): number | undefined => {
  if (deadlineAt === undefined) return undefined;
  const ms = new Date(deadlineAt).getTime();
  return Number.isFinite(ms) ? ms : undefined;
};

/** Deadline label, or undefined when there is none / it does not parse. */
const deadlineLabel = (deadlineAt: string | undefined): string | undefined => {
  const ms = deadlineMs(deadlineAt);
  return ms === undefined ? undefined : `deadline ${formatClock(ms)}`;
};

interface TimelineInput {
  readonly stopped: boolean;
  readonly stoppedAt: number | undefined;
  readonly deadlineAt: string | undefined;
  readonly now: Date;
}

const timelineEnd = ({ stopped, stoppedAt, deadlineAt, now }: TimelineInput): number => {
  if (stopped && stoppedAt !== undefined) return stoppedAt;
  return deadlineMs(deadlineAt) ?? now.getTime();
};

interface RightLabelInput {
  readonly stopped: boolean;
  readonly stopReason: StopReason | undefined;
  readonly stoppedAt: number | undefined;
  readonly startedAt: number;
  readonly deadlineAt: string | undefined;
}

const deadlineOrNone = (deadlineAt: string | undefined): string => {
  const ms = deadlineMs(deadlineAt);
  return ms === undefined ? "no deadline" : `deadline ${formatClock(ms)}`;
};

const rightLabel = ({
  stopped,
  stopReason,
  stoppedAt,
  startedAt,
  deadlineAt,
}: RightLabelInput): string => {
  if (stopped && stopReason !== undefined) {
    return `stopped ${formatClock(stoppedAt ?? startedAt)} · ${stopReason}`;
  }
  return deadlineAt === undefined ? "no deadline" : deadlineOrNone(deadlineAt);
};

const deadlinePercentOf = (
  deadlineAt: string | undefined,
  startedAt: number,
  endMs: number,
): number | null => {
  const ms = deadlineMs(deadlineAt);
  return ms === undefined ? null : timePosition(ms, startedAt, endMs);
};

const scaleNumbers = ({
  done,
  total,
  startedAt,
  deadlineAt,
  stoppedAt,
  stopReason,
  status,
  segments,
  now = new Date(),
}: NightScaleProps): Scale => {
  const stopped = isStopped(status);
  const endMs = timelineEnd({ stopped, stoppedAt, deadlineAt, now });
  return {
    done,
    total,
    startedAt,
    deadlineAt,
    now,
    endMs,
    fillPercent: clamp01(total <= 0 ? 0 : done / total) * PERCENT_BASE,
    nowPercent: timePosition(now.getTime(), startedAt, endMs),
    deadlinePercent: deadlinePercentOf(deadlineAt, startedAt, endMs),
    stopped,
    hasDeadline: deadlineMs(deadlineAt) !== undefined,
    statusLabel: rightLabel({ stopped, stopReason, stoppedAt, startedAt, deadlineAt }),
    segments,
  };
};

const renderSegments = (segments: readonly NightScaleSegment[], startMs: number, endMs: number) =>
  segments.map((segment) => {
    const from = timePosition(segment.from, startMs, endMs);
    const to = timePosition(segment.to, startMs, endMs);
    if (from === null || to === null || to <= from) {
      return null;
    }
    return (
      <div
        key={`${String(segment.from)}-${String(segment.to)}`}
        className="absolute inset-y-0 bg-accent opacity-40"
        style={{ left: `${String(from)}%`, width: `${String(to - from)}%` }}
      />
    );
  });

const Tick = ({ percent, className }: { readonly percent: number; readonly className: string }) => (
  <div aria-hidden className={className} style={{ left: `${String(percent)}%` }} />
);

/** Big count + percent on the left, the stop/deadline label on the right. */
const ScaleHeader = ({ scale }: { readonly scale: Scale }) => (
  <div className="flex flex-wrap items-baseline justify-between gap-1">
    <p className="wrap-anywhere font-mono text-[1.75rem] leading-none tabular-nums text-ink">
      {formatCount(scale.done)}
      <span className="text-base text-ink-2">
        {" "}
        / {pluralize(scale.total, "file")} · {formatPercent(scale.done, scale.total)}
      </span>
    </p>
    <p className="font-mono text-xs text-ink-2">{scale.statusLabel}</p>
  </div>
);

/** Screen-reader value text: counts plus the percent in words. */
const valueText = (done: number, total: number): string => {
  const percent =
    !Number.isFinite(total) || total <= 0
      ? "—"
      : `${String(Math.round((done / total) * PERCENT_BASE))} percent`;
  return `${formatCount(done)} of ${pluralize(total, "file")}, ${percent}`;
};

const TrackTicks = ({ scale }: { readonly scale: Scale }) => (
  <>
    {scale.deadlinePercent !== null && (
      <Tick
        percent={scale.deadlinePercent}
        className={`absolute inset-y-[-3px] w-px bg-accent ${scale.stopped ? "" : "opacity-70"}`}
      />
    )}
    {scale.nowPercent !== null && !scale.stopped && (
      <Tick percent={scale.nowPercent} className="absolute inset-y-[-3px] w-px bg-ink-2" />
    )}
  </>
);

/** The progressbar track: resume segments, fill, deadline and now ticks. */
const ProgressTrack = ({ scale }: { readonly scale: Scale }) => (
  <div
    role="progressbar"
    aria-valuenow={scale.done}
    aria-valuemin={0}
    // now must lie inside [min, max]: a run can report more files done than
    // the planned total (a late plan revision), and total can be 0.
    aria-valuemax={Math.max(scale.total, scale.done)}
    aria-valuetext={valueText(scale.done, scale.total)}
    aria-label="files processed"
    className="relative mt-2 h-2 border border-rule bg-surface"
  >
    {renderSegments(scale.segments ?? [], scale.startedAt, scale.endMs)}
    <div
      className="night-scale-fill absolute inset-y-0 left-0 bg-run"
      style={{ width: `${String(scale.fillPercent)}%` }}
    />
    <TrackTicks scale={scale} />
    {!scale.hasDeadline && (
      <div
        aria-hidden
        className="absolute inset-y-0 right-0 w-1 border-l border-dashed border-rule"
      />
    )}
  </div>
);

/** Axis labels under the track: start on the left, deadline-or-now right. */
const ScaleAxis = ({ scale }: { readonly scale: Scale }) => (
  <div className="mt-1 flex justify-between font-mono text-xs text-ink-2">
    <span>started {formatClock(scale.startedAt)}</span>
    <span>{deadlineLabel(scale.deadlineAt) ?? `now ${formatClock(scale.now.getTime())}`}</span>
  </div>
);

export const NightScale = (props: NightScaleProps): React.JSX.Element => {
  const scale = scaleNumbers(props);
  return (
    <section aria-label="scan progress">
      <ScaleHeader scale={scale} />
      <ProgressTrack scale={scale} />
      <ScaleAxis scale={scale} />
    </section>
  );
};
