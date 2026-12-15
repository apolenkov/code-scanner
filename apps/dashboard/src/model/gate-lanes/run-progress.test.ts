import { describe, expect, it } from "vitest";

import { settledOverall } from "./run-progress.js";

const testCase1 = (): void => {
  expect(
    settledOverall(
      {
        agw: { checked: 0, skipped: 0, errors: 5 },
        oss: { checked: 26, skipped: 0, errors: 0 },
      },
      26,
    ),
  ).toBe(5);
};

const testCase2 = (): void => {
  expect(settledOverall({ oss: { checked: 30, skipped: 0, errors: 0 } }, 26)).toBe(26);
};

const testCase3 = (): void => {
  expect(settledOverall({}, 26)).toBe(0);
  expect(settledOverall({ oss: { checked: 5, skipped: 0, errors: 0 } }, 0)).toBe(0);
};

describe("settledOverall", () => {
  it("takes the minimum across streams, not zero on a failed AGW", testCase1);

  it("clamps above the total", testCase2);

  it("is zero without streams or without a total", testCase3);
});
