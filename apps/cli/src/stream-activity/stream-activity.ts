// Per-stream movement stamps for the live progress snapshot (spec
// dashboard-history-progress): streamActivity[stream] is the epoch ms of the last
// change of the stream's whole {checked, skipped, errors} triple. The
// tracker's rebalancing (skipped → checked at a constant sum) still counts
// as movement, so the triple is compared field-by-field, never by sum.
// First observation sets the baseline without a stamp: a stream that never
// moved has no entry.

import { createStateCell } from "../scan-command/state-cell.js";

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
const nullRecord = <T>(entries: Iterable<readonly [string, T]>): Record<string, T> =>
  Object.assign(Object.create(null) as Record<string, T>, Object.fromEntries(entries));

const emptyStreamActivityState = (): StreamActivityState => ({
  prev: nullRecord<StreamCounters>([]),
  activity: nullRecord<number>([]),
});

const sameTriple = (left: StreamCounters, right: StreamCounters): boolean =>
  left.checked === right.checked && left.skipped === right.skipped && left.errors === right.errors;

const changedStreams = (
  state: StreamActivityState,
  observed: readonly (readonly [string, StreamCounters])[],
): readonly (readonly [string, StreamCounters])[] =>
  observed.filter(([stream, current]) => {
    const previous = state.prev[stream];
    return previous !== undefined && !sameTriple(previous, current);
  });

const firstSeenStreams = (
  state: StreamActivityState,
  observed: readonly (readonly [string, StreamCounters])[],
): readonly (readonly [string, StreamCounters])[] =>
  observed.filter(([stream]) => state.prev[stream] === undefined);

/** Pure next state for one progress event; `now` is the stamp for streams
 * that moved on this event. */
const nextStreamActivity = (
  state: StreamActivityState,
  perStream: Readonly<Record<string, StreamCounters>>,
  now: number,
): StreamActivityState => {
  const observed = Object.entries(perStream);
  const changed = changedStreams(state, observed);
  const firstSeen = firstSeenStreams(state, observed);
  const prev = nullRecord<StreamCounters>([
    ...Object.entries(state.prev).map(([stream, counters]) => [stream, { ...counters }] as const),
    ...firstSeen.map(([stream, current]) => [stream, { ...current }] as const),
    ...changed.map(([stream, current]) => [stream, { ...current }] as const),
  ]);
  const activity = nullRecord<number>([
    ...Object.entries(state.activity),
    ...changed.map(([stream]) => [stream, now] as const),
  ]);
  return { prev, activity };
};

export const createActivityTracker = (): {
  readonly track: (
    perStream: Readonly<Record<string, { checked: number; skipped: number; errors: number }>>,
    now: number,
  ) => Readonly<Record<string, number>>;
} => {
  const current = createStateCell(emptyStreamActivityState());
  return {
    track: (perStream, now) => {
      const next = nextStreamActivity(current.get(), perStream, now);
      current.set(next);
      return next.activity;
    },
  };
};
