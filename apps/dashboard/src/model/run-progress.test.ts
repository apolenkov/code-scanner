import { describe, expect, it } from "vitest";

import { settledOverall } from "./run-progress.js";

describe("settledOverall", () => {
  it("takes the minimum across streams, not zero on a failed AGW", () => {
    expect(
      settledOverall(
        {
          agw: { checked: 0, skipped: 0, errors: 5 },
          oss: { checked: 26, skipped: 0, errors: 0 },
        },
        26,
      ),
    ).toBe(5);
  });

  it("clamps above the total", () => {
    expect(
      settledOverall({ oss: { checked: 30, skipped: 0, errors: 0 } }, 26),
    ).toBe(26);
  });

  it("is zero without streams or without a total", () => {
    expect(settledOverall({}, 26)).toBe(0);
    expect(
      settledOverall({ oss: { checked: 5, skipped: 0, errors: 0 } }, 0),
    ).toBe(0);
  });
});
