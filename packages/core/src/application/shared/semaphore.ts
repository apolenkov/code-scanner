/** Minimal semaphore for bounded concurrency (spec scan-orchestration:
 * "per-stream bounded concurrency"). Pure synchronization — no I/O, so it
 * lives in application, not infrastructure. */

export interface Semaphore {
  /** Runs fn holding one slot; the slot is released on settle. */
  run<T>(fn: () => Promise<T>): Promise<T>;
}

/** Mutable gate state — a semaphore is a mutated counter by nature. */
interface SemState {
  readonly queue: (() => void)[];
  /** FIFO cursor — shift() is O(n) per release and degrades a deep
   * queue to quadratic time. */
  head: number;
  available: number;
}

/** Compact once the consumed prefix outweighs the live tail — keeps
 * the array bounded without a per-release O(n) shift. */
const COMPACT_HEAD = 256;

interface ReleaseResult {
  readonly next: (() => void) | undefined;
  readonly head: number;
  readonly available: number;
}

/** Hand the freed slot to the oldest waiter, or free it back to the
 * pool when the queue is drained. `head` only ever advances over
 * pushed entries, so a defined slot is always a real waiter. */
const release = (state: SemState): ReleaseResult => {
  const next = state.queue[state.head];
  if (next === undefined) {
    return { next: undefined, head: state.head, available: state.available + 1 };
  }
  let head = state.head + 1;
  if (head === state.queue.length || (head >= COMPACT_HEAD && head * 2 > state.queue.length)) {
    state.queue.splice(0, head);
    head = 0;
  }
  return { next, head, available: state.available };
};

export const createSemaphore = (limit: number): Semaphore => {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`semaphore limit must be a positive integer, got ${String(limit)}`);
  }
  const state: SemState = { queue: [], head: 0, available: limit };
  return {
    run: async <T>(fn: () => Promise<T>): Promise<T> => {
      await new Promise<void>((resolve) => {
        if (state.available > 0) {
          state.available -= 1;
          resolve();
          return;
        }
        state.queue.push(resolve);
      });
      try {
        return await fn();
      } finally {
        const released = release(state);
        state.head = released.head;
        state.available = released.available;
        released.next?.();
      }
    },
  };
};
