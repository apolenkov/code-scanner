import { useEffect, useReducer } from "react";

import { deadlinePreview } from "../../model/catalog-model/deadline.js";

/** "Stop at HH:MM" picker for night windows. The server resolves the absolute
 * timestamp at POST time; the preview text ("tomorrow 07:00 · in 7 h 56 m")
 * explains which night the typed time means. `now` ticks once a minute while
 * a deadline is set, so the preview cannot go stale in an open form. */
const TICK_MS = 60_000;

const INPUT_CLASS = "rounded-[2px] border border-control bg-surface px-2 py-1 text-xs text-ink";

/** Current time, re-rendered every minute while `active`. */
const useMinuteClock = (active: boolean): Date => {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(tick, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [active]);
  return new Date();
};

interface DeadlinePickerProps {
  readonly value: string | null;
  readonly onChange: (value: string | null) => void;
}

const TimeInput = ({ value, onChange }: DeadlinePickerProps) => (
  <label className="flex items-center gap-2 text-xs text-ink-2">
    Stop at
    <input
      type="time"
      className={INPUT_CLASS}
      value={value ?? ""}
      onChange={(event) => {
        onChange(event.target.value === "" ? null : event.target.value);
      }}
    />
  </label>
);

export const DeadlinePicker = ({ value, onChange }: DeadlinePickerProps): React.JSX.Element => {
  const now = useMinuteClock(value !== null);
  const preview = value === null ? null : deadlinePreview(value, now);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <TimeInput value={value} onChange={onChange} />
      {preview !== null && (
        <span className="font-mono text-xs text-ink-2">
          {preview.label} · {preview.inLabel}
        </span>
      )}
      {value !== null && (
        <button
          type="button"
          className="text-xs text-ink-2 underline underline-offset-2 hover:text-ink"
          onClick={() => {
            onChange(null);
          }}
        >
          no deadline
        </button>
      )}
    </div>
  );
};
