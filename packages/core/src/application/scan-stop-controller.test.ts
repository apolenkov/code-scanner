import { describe, expect, it } from "vitest";

import { createStopController } from "./scan-stop-controller.js";

describe("disposed stop controller", () => {
  it("does not arm a new deadline timer after dispose", () => {
    const scheduled: number[] = [];
    let clock = 1000;
    const controller = createStopController({
      now: () => clock,
      deadline: { at: 5000, graceMs: 10 },
      setTimer: (_fn: () => void, ms: number) => {
        scheduled.push(ms);
        return () => undefined;
      },
    });
    // The future deadline armed exactly one wait timer.
    expect(scheduled).toHaveLength(1);

    controller.dispose();
    // The clock passes the deadline after teardown: a checker must report the
    // state instead of arming a fresh timer whose handle is never released.
    clock = 6000;
    expect(controller.check()).toBeUndefined();
    expect(scheduled).toHaveLength(1);
  });
});
