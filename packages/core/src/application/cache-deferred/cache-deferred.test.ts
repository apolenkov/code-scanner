import { describe, expect, it } from "vitest";

import type { StoredDetectorResult } from "../detector.port.js";
import { createStateCell } from "../scan-stream-control/state-cell.js";
import type { CacheStore } from "./cache.port.js";
import { createDeferredCacheStore } from "./cache-deferred.js";

const RESULT = { findings: [] } as unknown as StoredDetectorResult;

interface InnerState {
  readonly written: ReadonlyMap<string, StoredDetectorResult>;
  readonly flushes: number;
}

const innerStore = (): CacheStore & {
  readonly written: () => ReadonlyMap<string, StoredDetectorResult>;
  readonly flushes: () => number;
} => {
  const cell = createStateCell<InnerState>({ written: new Map(), flushes: 0 });
  return {
    written: () => cell.get().written,
    flushes: () => cell.get().flushes,
    get: (key: string) => cell.get().written.get(key),
    set: (key: string, value: StoredDetectorResult) => {
      const state = cell.get();
      cell.set({ ...state, written: new Map([...state.written, [key, value]]) });
    },
    flush: () => {
      const state = cell.get();
      cell.set({ ...state, flushes: state.flushes + 1 });
      return Promise.resolve();
    },
  };
};

describe("createDeferredCacheStore", () => {
  it("holds writes back until commit, serving them to reads meanwhile", async () => {
    const inner = innerStore();
    const deferred = createDeferredCacheStore(inner);
    deferred.store.set("k", RESULT);
    await deferred.store.flush();
    expect(deferred.store.get("k")).toBe(RESULT);
    expect(inner.written().size).toBe(0);
    expect(inner.flushes()).toBe(0);
    await deferred.commit();
    expect(inner.written().get("k")).toBe(RESULT);
    expect(inner.flushes()).toBe(1);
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
    expect(inner.written().size).toBe(0);
  });
});
