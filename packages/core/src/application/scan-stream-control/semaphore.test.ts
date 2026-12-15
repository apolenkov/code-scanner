// The wait queue must be FIFO under sustained load — the old
// shift()-based implementation was O(n) per release and degraded to
// quadratic time on deep queues. Order and capacity are the contract.

import { describe, expect, it } from "vitest";

import {
  createCollector,
  createPeakTracker,
} from "../scan-orchestrator/scan-orchestrator.fixture.js";
import { createSemaphore } from "./semaphore.js";

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("semaphore", () => {
  it("runs queued tasks strictly FIFO", async () => {
    const sem = createSemaphore(1);
    const order = createCollector<number>();
    const runs = Array.from({ length: 200 }, (_, i) =>
      sem.run(async () => {
        order.add(i);
        await tick();
      }),
    );
    await Promise.all(runs);
    expect(order.items()).toEqual(Array.from({ length: 200 }, (_, i) => i));
  });
});

describe("semaphore (part 2)", () => {
  it("a deep queue keeps FIFO and never exceeds the limit", async () => {
    const limit = 3;
    const sem = createSemaphore(limit);
    const started = createCollector<number>();
    const active = createPeakTracker();
    const runs = Array.from({ length: 150 }, (_, i) =>
      sem.run(async () => {
        started.add(i);
        active.enter();
        await tick();
        active.leave();
      }),
    );
    await Promise.all(runs);
    expect(started.items()).toEqual(Array.from({ length: 150 }, (_, i) => i));
    expect(active.peak()).toBeLessThanOrEqual(limit);
  });
  it("rejects a non-positive limit", () => {
    expect(() => createSemaphore(0)).toThrow(/positive integer/);
  });
});
