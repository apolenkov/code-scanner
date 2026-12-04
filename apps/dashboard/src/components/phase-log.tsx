/** Last-N phase log inside a closed disclosure: consecutive duplicates
 * collapse ("scan × 3"), auto-scroll pauses on hover or toggle. */

import { useEffect, useRef, useState } from "react";

import type { StampedPhase } from "../hooks/use-scan-progress.js";
import { formatClock } from "../model/format.js";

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
  const lines: LogLine[] = [];
  for (const phase of phases) {
    // `.at(-1)` types the miss as undefined (unlike indexing), so the
    // optional chain below is load-bearing, not lint noise.
    const last = lines.at(-1);
    if (last?.name !== phase.name || last.detail !== phase.detail) {
      lines.push({
        key: `${phase.seq}`,
        name: phase.name,
        ...(phase.detail === undefined ? {} : { detail: phase.detail }),
        at: phase.at,
        count: 1,
      });
    } else {
      lines[lines.length - 1] = {
        ...last,
        count: last.count + 1,
        at: phase.at,
      };
    }
  }
  return lines;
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

export const PhaseLog = ({
  phases,
}: {
  readonly phases: readonly StampedPhase[];
}) => {
  const frameRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const frame = frameRef.current;
    if (!paused && frame !== null) {
      frame.scrollTop = frame.scrollHeight;
    }
  }, [phases, paused]);

  const visible = dedupePhases(phases.slice(-VISIBLE_PHASES));

  return (
    <details>
      <summary className="cursor-pointer font-mono text-xs text-ink-2">
        Activity
      </summary>
      <AutoscrollToggle
        paused={paused}
        onToggle={() => setPaused((current) => !current)}
      />
      <div
        ref={frameRef}
        role="region"
        aria-label="phase log"
        aria-live="off"
        tabIndex={0}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        className="max-h-40 overflow-y-auto border border-rule bg-surface px-3 py-2 font-mono text-xs text-ink-2"
      >
        <ol>
          <PhaseLines lines={visible} />
        </ol>
      </div>
    </details>
  );
};
