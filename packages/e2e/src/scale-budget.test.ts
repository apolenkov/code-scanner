import { describe, expect, it } from "vitest";

import { checkBudget, type ScaleBudget } from "./scale-budget.js";

const budget: ScaleBudget = {
  maxWallMs: 10_000,
  maxSampledRssMb: 800,
  minFilesPerSec: 350,
};
const ok = { wallMs: 4000, sampledMaxRssMb: 300, filesPerSec: 1200 };

const LIMIT_CASES = [
  {
    name: "wallMs",
    result: { ...ok, wallMs: 10_001 },
    got: "10001",
    limit: "10000",
  },
  {
    name: "sampledMaxRssMb",
    result: { ...ok, sampledMaxRssMb: 801 },
    got: "801",
    limit: "800",
  },
  {
    name: "filesPerSec",
    result: { ...ok, filesPerSec: 349 },
    got: "349",
    limit: "350",
  },
];

const insideBudgetTest = (): void => {
  it("returns no violations inside the budget, limits included", () => {
    expect(checkBudget(ok, budget)).toEqual([]);
    expect(checkBudget({ wallMs: 10_000, sampledMaxRssMb: 800, filesPerSec: 350 }, budget)).toEqual(
      [],
    );
  });
};

const limitCaseTest = (): void => {
  it.each(LIMIT_CASES)(
    "names $name with measured value and limit",
    ({ name, result, got, limit }) => {
      const violations = checkBudget(result, budget);
      expect(violations).toHaveLength(1);
      expect(violations[0]).toContain(name);
      expect(violations[0]).toContain(got);
      expect(violations[0]).toContain(limit);
    },
  );
};

const allBreachedTest = (): void => {
  it("reports every breached metric", () => {
    const violations = checkBudget(
      { wallMs: 99_999, sampledMaxRssMb: 9999, filesPerSec: 1 },
      budget,
    );
    expect(violations).toHaveLength(3);
  });
};

describe("checkBudget", () => {
  insideBudgetTest();
  limitCaseTest();
  allBreachedTest();
});
