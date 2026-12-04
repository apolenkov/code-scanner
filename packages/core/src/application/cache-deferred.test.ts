import { describe, expect, it } from "vitest";

import type { CacheStore } from "./cache.port.js";
import { createDeferredCacheStore } from "./cache-deferred.js";
import type { StoredDetectorResult } from "./detector.port.js";

const RESULT = { findings: [] } as unknown as StoredDetectorResult;

const innerStore = (): CacheStore & {
  readonly written: Map<string, StoredDetectorResult>;
  flushes: number;
} => {
  const written = new Map<string, StoredDetectorResult>();
  const store = {
    written,
    flushes: 0,
    get: (key: string) => written.get(key),
    set: (key: string, value: StoredDetectorResult) => {
      written.set(key, value);
    },
    flush: () => {
      store.flushes += 1;
      return Promise.resolve();
    },
  };
  return store;
};

describe("createDeferredCacheStore", () => {
  it("holds writes back until commit, serving them to reads meanwhile", async () => {
    const inner = innerStore();
    const deferred = createDeferredCacheStore(inner);
    deferred.store.set("k", RESULT);
    await deferred.store.flush();
    expect(deferred.store.get("k")).toBe(RESULT);
    expect(inner.written.size).toBe(0);
    expect(inner.flushes).toBe(0);
    await deferred.commit();
    expect(inner.written.get("k")).toBe(RESULT);
    expect(inner.flushes).toBe(1);
  });

  it("reads through to the inner store", () => {
    const inner = innerStore();
    inner.set("old", RESULT);
    expect(createDeferredCacheStore(inner).store.get("old")).toBe(RESULT);
  });

  it("writes nothing when discarded", async () => {
    const inner = innerStore();
    const deferred = createDeferredCacheStore(inner);
    deferred.store.set("k", RESULT);
    deferred.discard();
    await deferred.commit();
    expect(inner.written.size).toBe(0);
  });
});
