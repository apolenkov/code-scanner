import { describe, expect, it } from "vitest";

import { stalledStreams } from "./stall.js";

const testCase1 = (): void => {
  const now = 1_000_000;
  expect(running({ oss: now - 120_000 }, now)).toEqual([]);
  expect(running({ oss: now - 120_001 }, now)).toEqual(["oss"]);
};

const testCase2 = (): void => {
  expect(running(undefined, 1_000_000)).toEqual([]);
};

const testCase3 = (): void => {
  const now = 1_000_000;
  expect(running({}, now, { streams: ["pi"], sinceAt: now - 180_000 })).toEqual(["pi"]);
};

const testCase4 = (): void => {
  expect(running({}, 1_000_000, { streams: ["pi"] })).toEqual([]);
};

const testCase5 = (): void => {
  expect(
    stalledStreams({ streamActivity: { oss: 0 }, now: 1_000_000, status: "completed" }),
  ).toEqual([]);
};

const testCase6 = (): void => {
  expect(running({ oss: 1_000_000 - 60_000 }, 1_000_000)).toEqual([]);
};

const testCase7 = (): void => {
  expect(running({ oss: 1_000_000 - 60_000, agw: 1_000_000 - 180_000 }, 1_000_000)).toEqual([
    "agw",
  ]);
};

const running = (
  streamActivity: Readonly<Record<string, number>> | undefined,
  now: number,
  rest: { readonly streams?: readonly string[]; readonly sinceAt?: number } = {},
) => stalledStreams({ streamActivity, now, status: "running", ...rest });

describe("stalledStreams", () => {
  it("applies the two-minute threshold at the boundary", testCase1);

  it("returns no stalls without activity", testCase2);

  it("flags a selected stream that never moved", testCase3);

  it("ignores a stream without any baseline", testCase4);

  it("returns no stalls while the scan is not running", testCase5);

  it("keeps streams with recent movement", testCase6);

  it("flags streams idle past the threshold", testCase7);
});
