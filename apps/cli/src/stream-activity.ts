// Per-stream movement stamps for the live progress snapshot (spec
// dashboard-history): streamActivity[stream] is the epoch ms of the last
// change of the stream's whole {checked, skipped, errors} triple. The
// tracker's rebalancing (skipped → checked at a constant sum) still counts
// as movement, so the triple is compared field-by-field, never by sum.
// First observation sets the baseline without a stamp: a stream that never
// moved has no entry.

interface StreamCounters {
  readonly checked: number;
  readonly skipped: number;
  readonly errors: number;
}

interface StreamActivityState {
  readonly prev: Readonly<Record<string, StreamCounters>>;
  readonly activity: Readonly<Record<string, number>>;
}

// Null-prototype maps: a custom detector id can be `__proto__`, and a
// plain `{}` would route that key through the prototype setter on write
// and read back Object.prototype on a miss instead of `undefined`.
const emptyStreamActivityState = (): StreamActivityState => ({
  prev: Object.create(null) as Record<string, StreamCounters>,
  activity: Object.create(null) as Record<string, number>,
});

const copyCounters = (
  source: Readonly<Record<string, StreamCounters>>,
): Record<string, StreamCounters> => {
  const out = Object.create(null) as Record<string, StreamCounters>;
  for (const [key, value] of Object.entries(source)) {
    out[key] = { ...value };
  }
  return out;
};

const copyActivity = (
  source: Readonly<Record<string, number>>,
): Record<string, number> => {
  const out = Object.create(null) as Record<string, number>;
  for (const [key, value] of Object.entries(source)) {
    out[key] = value;
  }
  return out;
};

const sameTriple = (left: StreamCounters, right: StreamCounters): boolean =>
  left.checked === right.checked &&
  left.skipped === right.skipped &&
  left.errors === right.errors;

/** Pure next state for one progress event; `now` is the stamp for streams
 * that moved on this event. */
const nextStreamActivity = (
  state: StreamActivityState,
  perStream: Readonly<Record<string, StreamCounters>>,
  now: number,
): StreamActivityState => {
  const prev = copyCounters(state.prev);
  const activity = copyActivity(state.activity);
  for (const [stream, current] of Object.entries(perStream)) {
    const previous = state.prev[stream];
    if (previous === undefined) {
      prev[stream] = { ...current };
      continue;
    }
    if (!sameTriple(previous, current)) {
      prev[stream] = { ...current };
      activity[stream] = now;
    }
  }
  return { prev, activity };
};

export const createActivityTracker = (): {
  readonly track: (
    perStream: Readonly<
      Record<string, { checked: number; skipped: number; errors: number }>
    >,
    now: number,
  ) => Readonly<Record<string, number>>;
} => {
  const holder = { current: emptyStreamActivityState() };
  return {
    track: (perStream, now) => {
      holder.current = nextStreamActivity(holder.current, perStream, now);
      return holder.current.activity;
    },
  };
};
