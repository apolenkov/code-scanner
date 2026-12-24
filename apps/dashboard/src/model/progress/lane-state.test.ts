import { describe, expect, it } from "vitest";

import { type LaneInput, laneStatusOf } from "./lane-state.js";

const input = (overrides: Partial<LaneInput>): LaneInput => ({
  settled: 0,
  total: 26,
  checked: 0,
  errors: 0,
  stalled: false,
  ...overrides,
});

const doneWhileRunning = (): void => {
  expect(laneStatusOf(input({ settled: 26, checked: 26 }))).toBe("done");
};

const untouchedWaiting = (): void => {
  expect(laneStatusOf(input({}))).toBe("waiting");
};

const fullyErrored = (): void => {
  expect(laneStatusOf(input({ settled: 26, errors: 26 }))).toBe("failed");
};

const partiallyErrored = (): void => {
  expect(laneStatusOf(input({ settled: 26, checked: 25, errors: 1 }))).toBe("done-with-errors");
};

const stalledPreferred = (): void => {
  expect(laneStatusOf(input({ stalled: true }))).toBe("stalled");
};

const terminalShort = (): void => {
  expect(laneStatusOf(input({ settled: 10, checked: 10, terminal: true }))).toBe("stopped-short");
};

const terminalNeverSettled = (): void => {
  expect(laneStatusOf(input({ terminal: true }))).toBe("stopped-short");
};

describe("laneStatusOf", () => {
  it("reads done from the counters even while the scan is running", doneWhileRunning);
  it("marks an untouched stream as waiting", untouchedWaiting);
  it("marks a fully errored stream as failed", fullyErrored);
  it("marks a partially errored stream as done with errors", partiallyErrored);
  it("prefers stalled over waiting for a quiet stream", stalledPreferred);
  it("marks a terminal lane that stopped short of the total", terminalShort);
  it("marks a terminal lane that never settled", terminalNeverSettled);
});
