import { describe, expect, it, vi } from "vitest";

import { createStateCell } from "../scan-stream-control/state-cell.js";
import { createStopController } from "./scan-stop-controller.js";

describe("disposed stop controller", () => {
  it("does not arm a new deadline timer after dispose", () => {
    const setTimer = vi.fn<(_fn: () => void, _ms: number) => () => void>(() => () => undefined);
    const clock = createStateCell(1000);
    const controller = createStopController({
      now: () => clock.get(),
      deadline: { at: 5000, graceMs: 10 },
      setTimer,
    });
    // The future deadline armed exactly one wait timer.
    expect(setTimer).toHaveBeenCalledOnce();

    controller.dispose();
    // The clock passes the deadline after teardown: a checker must report the
    // state instead of arming a fresh timer whose handle is never released.
    clock.set(6000);
    expect(controller.check()).toBeUndefined();
    expect(setTimer).toHaveBeenCalledOnce();
  });
});
