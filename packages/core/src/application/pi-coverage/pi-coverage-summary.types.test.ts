import { describe, expect, expectTypeOf, it } from "vitest";

import type { PiCoverageCounts, PiCoverageSummary } from "../scan-stream-control/scan-types.js";

const counts: PiCoverageCounts = {
  eligible: 0,
  selected: 0,
  checked: 0,
  notSelected: 0,
  errors: 0,
  technicalSkipped: 0,
  calls: 0,
};

type Assignable<From, To> = From extends To ? true : false;
type HasNoExtraKeys<T, U> = Exclude<keyof T, keyof U> extends never ? true : false;
type TriageWithoutThreshold = PiCoverageCounts & { readonly mode: "triage" };
type FullWithThreshold = PiCoverageCounts & { readonly mode: "full"; readonly threshold: number };

export const triage: PiCoverageSummary = {
  ...counts,
  mode: "triage",
  threshold: 0.3,
};
export const full: PiCoverageSummary = { ...counts, mode: "full" };

describe("PiCoverageSummary type contract", () => {
  it("discriminates on mode", () => {
    expect(triage.mode).toBe("triage");
    expect(full.mode).toBe("full");
    expectTypeOf<Assignable<TriageWithoutThreshold, PiCoverageSummary>>().toEqualTypeOf<false>();
    expectTypeOf<HasNoExtraKeys<FullWithThreshold, PiCoverageSummary>>().toEqualTypeOf<false>();
  });
});
