import { describe, expect, it } from "vitest";

import type { PiCoverageCounts, PiCoverageSummary } from "./scan-types.js";

const counts: PiCoverageCounts = {
  eligible: 0,
  selected: 0,
  checked: 0,
  notSelected: 0,
  errors: 0,
  technicalSkipped: 0,
  calls: 0,
};

// Compile-time contract: `pnpm typecheck` fails if an expectation below stops
// holding, because an unused @ts-expect-error is itself an error.
export const triage: PiCoverageSummary = {
  ...counts,
  mode: "triage",
  threshold: 0.3,
};
export const full: PiCoverageSummary = { ...counts, mode: "full" };

// @ts-expect-error triage mode requires a threshold
export const triageWithoutThreshold: PiCoverageSummary = {
  ...counts,
  mode: "triage",
};

export const fullWithThreshold: PiCoverageSummary = {
  ...counts,
  mode: "full",
  // @ts-expect-error full mode carries no threshold
  threshold: 0.3,
};

describe("PiCoverageSummary type contract", () => {
  it("discriminates on mode", () => {
    expect(triage.mode).toBe("triage");
    expect(full.mode).toBe("full");
  });
});
