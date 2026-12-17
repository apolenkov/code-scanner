import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

import type * as runLockModule from "../row-codecs/run-lock.js";

vi.mock("../row-codecs/run-lock.js", async (importOriginal) => {
  const mod = await importOriginal<typeof runLockModule>();
  return {
    ...mod,
    createRunLock: vi.fn(() => {
      throw new Error("lock wiring failed");
    }),
  };
});

const { openHistory } = await import("../index.js");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("openHistory post-open failure", () => {
  it("closes the database handle when run-lock wiring throws", () => {
    const closeSpy = vi.spyOn(DatabaseSync.prototype, "close");

    // configureDb closes only its own failures; a throw after it must not
    // leak the handle (and its -wal/-shm sidecars).
    expect(() => openHistory(":memory:")).toThrow(/lock wiring failed/);
    expect(closeSpy).toHaveBeenCalled();
  });
});
