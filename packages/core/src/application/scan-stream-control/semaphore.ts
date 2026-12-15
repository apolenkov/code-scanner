/** Minimal semaphore for bounded concurrency (spec scan-orchestration:
 * "per-stream bounded concurrency"). Pure synchronization — no I/O, so it
 * lives in application, not infrastructure. */

import { createStateCell, type StateCell } from "./state-cell.js";

export interface Semaphore {
  /** Runs fn holding one slot; the slot is released on settle. */
  run<T>(fn: () => Promise<T>): Promise<T>;
}

/** Gate state — a semaphore is a mutated counter by nature. */
interface SemState {
  readonly queue: readonly (() => void)[];
  /** FIFO cursor — slicing is O(n) per release and degrades a deep
   * queue to quadratic time. */
  readonly head: number;
  readonly available: number;
}

/** Compact once the consumed prefix outweighs the live tail — keeps
 * the array bounded without a per-release O(n) shift. */
const COMPACT_HEAD = 256;

const compacted = (state: SemState): SemState => {
  const { queue, head } = state;
  if (head === queue.length) {
    return { ...state, queue: [], head: 0 };
  }
  if (head >= COMPACT_HEAD && head * 2 > queue.length) {
    return { ...state, queue: queue.slice(head), head: 0 };
  }
  return state;
};

/** Hand the freed slot to the oldest waiter, or free it back to the
 * pool when the queue is drained. `head` only ever advances over
 * pushed entries, so a defined slot is always a real waiter. */
const release = (cell: StateCell<SemState>): void => {
  const state = cell.get();
  const next = state.queue[state.head];
  if (next === undefined) {
    cell.set({ ...state, available: state.available + 1 });
    return;
  }
  cell.set(compacted({ ...state, head: state.head + 1 }));
  next();
};

export const createSemaphore = (limit: number): Semaphore => {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`semaphore limit must be a positive integer, got ${String(limit)}`);
  }
  const cell = createStateCell<SemState>({ queue: [], head: 0, available: limit });
  return {
    run: async <T>(fn: () => Promise<T>): Promise<T> => {
      await new Promise<void>((resolve) => {
        const state = cell.get();
        if (state.available > 0) {
          cell.set({ ...state, available: state.available - 1 });
          resolve();
          return;
        }
        cell.set({ ...state, queue: [...state.queue, resolve] });
      });
      try {
        return await fn();
      } finally {
        release(cell);
      }
    },
  };
};
