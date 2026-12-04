import { describe, expect, it } from "vitest";

import { checkBudget, type ScaleBudget } from "./scale-budget.js";

const budget: ScaleBudget = {
  maxWallMs: 10_000,
  maxSampledRssMb: 800,
  minFilesPerSec: 350,
};
const ok = { wallMs: 4000, sampledMaxRssMb: 300, filesPerSec: 1200 };

describe("checkBudget", () => {
  it("returns no violations inside the budget, limits included", () => {
    expect(checkBudget(ok, budget)).toEqual([]);
    expect(
      checkBudget(
        { wallMs: 10_000, sampledMaxRssMb: 800, filesPerSec: 350 },
        budget,
      ),
    ).toEqual([]);
  });

  it.each([
    ["wallMs", { ...ok, wallMs: 10_001 }, "10001", "10000"],
    ["sampledMaxRssMb", { ...ok, sampledMaxRssMb: 801 }, "801", "800"],
    ["filesPerSec", { ...ok, filesPerSec: 349 }, "349", "350"],
  ])("names %s with measured value and limit", (name, result, got, limit) => {
    const violations = checkBudget(result, budget);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(name);
    expect(violations[0]).toContain(got);
    expect(violations[0]).toContain(limit);
  });

  it("reports every breached metric", () => {
    const violations = checkBudget(
      { wallMs: 99_999, sampledMaxRssMb: 9999, filesPerSec: 1 },
      budget,
    );
    expect(violations).toHaveLength(3);
  });
});
