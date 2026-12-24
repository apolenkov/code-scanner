// Cache store whose writes wait for a verdict (ADR 0023): with a pin taken from
// the endpoint, results may enter the persistent cache only after the end-of-run
// probe confirmed the same deployment, otherwise they are dropped. Reads see the
// run's own pending writes, then the inner store.

import type { CacheStore } from "../ports/cache.port.js";
import type { StoredDetectorResult } from "../ports/detector.port.js";

export interface DeferredCacheStore {
  readonly store: CacheStore;
  /** Moves the held writes into the inner store and flushes it. */
  commit(): Promise<void>;
  /** Drops the held writes; a later commit writes nothing. */
  discard(): void;
}

export const createDeferredCacheStore = (inner: CacheStore): DeferredCacheStore => {
  const held = new Map<string, StoredDetectorResult>();
  return {
    store: {
      get: (key) => held.get(key) ?? inner.get(key),
      set: (key, result) => {
        held.set(key, result);
      },
      flush: () => Promise.resolve(),
    },
    commit: async () => {
      held.forEach((result, key) => {
        inner.set(key, result);
      });
      held.clear();
      await inner.flush();
    },
    discard: () => {
      held.clear();
    },
  };
};
