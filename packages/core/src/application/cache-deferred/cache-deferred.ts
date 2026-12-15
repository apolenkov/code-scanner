// Cache store whose writes wait for a verdict (ADR 0023): with a pin taken from
// the endpoint, results may enter the persistent cache only after the end-of-run
// probe confirmed the same deployment, otherwise they are dropped. Reads see the
// run's own pending writes, then the inner store.

import type { StoredDetectorResult } from "../detector.port.js";
import { createStateCell } from "../scan-stream-control/state-cell.js";
import type { CacheStore } from "./cache.port.js";

export interface DeferredCacheStore {
  readonly store: CacheStore;
  /** Moves the held writes into the inner store and flushes it. */
  commit(): Promise<void>;
  /** Drops the held writes; a later commit writes nothing. */
  discard(): void;
}

export const createDeferredCacheStore = (inner: CacheStore): DeferredCacheStore => {
  const held = createStateCell<ReadonlyMap<string, StoredDetectorResult>>(new Map());
  return {
    store: {
      get: (key) => held.get().get(key) ?? inner.get(key),
      set: (key, result) => {
        held.set(new Map([...held.get(), [key, result]]));
      },
      flush: () => Promise.resolve(),
    },
    commit: async () => {
      held.get().forEach((result, key) => {
        inner.set(key, result);
      });
      held.set(new Map());
      await inner.flush();
    },
    discard: () => {
      held.set(new Map());
    },
  };
};
