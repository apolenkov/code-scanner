/** Last-N phase log inside a closed disclosure: consecutive duplicates
 * collapse ("scan × 3"), auto-scroll pauses on hover or toggle. */

import { useEffect, useRef, useState } from "react";

import type { StampedPhase } from "../../hooks/use-scan-detail/use-scan-progress.js";
import { formatClock } from "../../model/file-adapter/format.js";

const VISIBLE_PHASES = 20;

interface LogLine {
  readonly key: string;
  readonly name: string;
  readonly detail?: string;
  readonly at: number;
  readonly count: number;
}

/** Collapse consecutive repeats: same name and detail share one line. */
const dedupePhases = (phases: readonly StampedPhase[]): readonly LogLine[] => {
  const starts = phases
    .map((phase, index) => {
      const previous = phases[index - 1];
      return index === 0 || previous?.name !== phase.name || previous.detail !== phase.detail
        ? index
        : -1;
    })
    .filter((index) => index >= 0);
  return starts.flatMap((start, position) => {
    const first = phases[start];
    if (first === undefined) {
      return [];
    }
    const end = starts[position + 1] ?? phases.length;
    const run = phases.slice(start, end);
    return [
      {
        key: String(first.seq),
        name: first.name,
        ...(first.detail === undefined ? {} : { detail: first.detail }),
        at: run.at(-1)?.at ?? first.at,
        count: run.length,
      },
    ];
  });
};
const useAutoscroll = (
  phases: readonly StampedPhase[],
  paused: boolean,
): React.RefObject<HTMLDivElement | null> => {
  const frameRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = frameRef.current;
    if (!paused && frame !== null && typeof frame.scrollTo === "function") {
      frame.scrollTo({ top: frame.scrollHeight });
    }
  }, [phases, paused]);
  return frameRef;
};

/** The log lines themselves — one list item per collapsed phase. */
const PhaseLines = ({ lines }: { readonly lines: readonly LogLine[] }) => (
  <>
    {lines.map((line) => (
      <li key={line.key} className="whitespace-nowrap">
        <span className="text-ink">{line.name}</span>
        {line.detail !== undefined && <span> {line.detail}</span>}
        {line.count > 1 && <span> × {line.count}</span>}
        <span> · {formatClock(line.at)}</span>
      </li>
    ))}
    {lines.length === 0 && <li>waiting for the first phase…</li>}
  </>
);

const AutoscrollToggle = ({
  paused,
  onToggle,
}: {
  readonly paused: boolean;
  readonly onToggle: () => void;
}) => (
  <div className="flex justify-end">
    <button
      type="button"
      aria-pressed={paused}
      onClick={onToggle}
      className="min-h-6 font-mono text-xs text-ink-2 underline"
    >
      {paused ? "resume autoscroll" : "pause autoscroll"}
    </button>
  </div>
);

/** Scrollable frame of the log; it tells when the pointer enters and leaves. */
const LogFrame = ({
  frameRef,
  lines,
  onHover,
}: {
  readonly frameRef: React.RefObject<HTMLDivElement | null>;
  readonly lines: readonly LogLine[];
  readonly onHover: (inside: boolean) => void;
}) => (
  <div
    ref={frameRef}
    role="region"
    aria-label="phase log"
    aria-live="off"
    tabIndex={0}
    onMouseEnter={() => {
      onHover(true);
    }}
    onMouseLeave={() => {
      onHover(false);
    }}
    className="max-h-40 overflow-y-auto border border-rule bg-surface px-3 py-2 font-mono text-xs text-ink-2"
  >
    <ol>
      <PhaseLines lines={lines} />
    </ol>
  </div>
);

export const PhaseLog = ({
  phases,
}: {
  readonly phases: readonly StampedPhase[];
}): React.JSX.Element => {
  const [paused, setPaused] = useState(false);
  const frameRef = useAutoscroll(phases, paused);
  const visible = dedupePhases(phases.slice(-VISIBLE_PHASES));

  return (
    <details>
      <summary className="cursor-pointer font-mono text-xs text-ink-2">Activity</summary>
      <AutoscrollToggle
        paused={paused}
        onToggle={() => {
          setPaused((current) => !current);
        }}
      />
      <LogFrame frameRef={frameRef} lines={visible} onHover={setPaused} />
    </details>
  );
};
