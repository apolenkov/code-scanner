// The wait queue must be FIFO under sustained load — the old
// shift()-based implementation was O(n) per release and degraded to
// quadratic time on deep queues. Order and capacity are the contract.

import { describe, expect, it } from "vitest";

import { createSemaphore } from "./semaphore.js";

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("semaphore", () => {
  it("runs queued tasks strictly FIFO", async () => {
    const sem = createSemaphore(1);
    const order: number[] = [];
    const runs = Array.from({ length: 200 }, (_, i) =>
      sem.run(async () => {
        order.push(i);
        await tick();
      }),
    );
    await Promise.all(runs);
    expect(order).toEqual(Array.from({ length: 200 }, (_, i) => i));
  });

  it("a deep queue keeps FIFO and never exceeds the limit", async () => {
    const limit = 3;
    const sem = createSemaphore(limit);
    let inFlight = 0;
    let maxInFlight = 0;
    const started: number[] = [];
    const runs = Array.from({ length: 150 }, (_, i) =>
      sem.run(async () => {
        started.push(i);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await tick();
        inFlight -= 1;
      }),
    );
    await Promise.all(runs);
    expect(started).toEqual(Array.from({ length: 150 }, (_, i) => i));
    expect(maxInFlight).toBeLessThanOrEqual(limit);
  });

  it("rejects a non-positive limit", () => {
    expect(() => createSemaphore(0)).toThrow(/positive integer/);
  });
});
