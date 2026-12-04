import { describe, expect, it } from "vitest";

import { laneStatusOf } from "./lane-state.js";

describe("laneStatusOf", () => {
  it("reads done from the counters even while the scan is running", () => {
    expect(
      laneStatusOf({
        settled: 26,
        total: 26,
        checked: 26,
        errors: 0,
        stalled: false,
      }),
    ).toBe("done");
  });

  it("marks an untouched stream as waiting", () => {
    expect(
      laneStatusOf({
        settled: 0,
        total: 26,
        checked: 0,
        errors: 0,
        stalled: false,
      }),
    ).toBe("waiting");
  });

  it("marks a fully errored stream as failed", () => {
    expect(
      laneStatusOf({
        settled: 26,
        total: 26,
        checked: 0,
        errors: 26,
        stalled: false,
      }),
    ).toBe("failed");
  });

  it("marks a partially errored stream as done with errors", () => {
    expect(
      laneStatusOf({
        settled: 26,
        total: 26,
        checked: 25,
        errors: 1,
        stalled: false,
      }),
    ).toBe("done-with-errors");
  });

  it("prefers stalled over waiting for a quiet stream", () => {
    expect(
      laneStatusOf({
        settled: 0,
        total: 26,
        checked: 0,
        errors: 0,
        stalled: true,
      }),
    ).toBe("stalled");
  });

  it("marks a terminal lane that stopped short of the total", () => {
    expect(
      laneStatusOf({
        settled: 10,
        total: 26,
        checked: 10,
        errors: 0,
        stalled: false,
        terminal: true,
      }),
    ).toBe("stopped-short");
  });

  it("marks a terminal lane that never settled", () => {
    expect(
      laneStatusOf({
        settled: 0,
        total: 26,
        checked: 0,
        errors: 0,
        stalled: false,
        terminal: true,
      }),
    ).toBe("stopped-short");
  });
});
