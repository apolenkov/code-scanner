import { describe, expect, expectTypeOf, it } from "vitest";

import type { SkipReason } from "./file-item.js";
import type { FileVerdict, Verdict } from "./verdict.js";
import { PI_PATH_REASONS, PI_SELECTION_REASONS } from "./verdict.js";
import { isPiPathReason, isPiPathStatus, VERDICTS } from "./verdict.js";

const reasonOf = (verdict: FileVerdict): SkipReason | undefined =>
  verdict.verdict === "skipped" ? verdict.reason : undefined;

const codeOf = (verdict: FileVerdict): string | undefined =>
  verdict.verdict === "error" ? verdict.code : undefined;

describe("VERDICTS", () => {
  it("lists flagged | clean | error | skipped", () => {
    expect(VERDICTS).toEqual(["flagged", "clean", "error", "skipped"]);
  });
});

const verdictVariants: readonly FileVerdict[] = [
  { path: "src/a.ts", verdict: "flagged", findingIds: ["f1", "f2"] },
  { path: "src/b.ts", verdict: "clean", findingIds: [] },
  {
    path: "src/c.ts",
    verdict: "error",
    code: "agw-http-failed",
    findingIds: [],
  },
  {
    path: "assets/logo.png",
    verdict: "skipped",
    reason: "binary",
    findingIds: [],
  },
];

const roundTripVerdictsTest = (): void => {
  it("round-trips each verdict variant through JSON identically", () => {
    verdictVariants.forEach((verdict) => {
      expect(JSON.parse(JSON.stringify(verdict))).toEqual(verdict);
    });
  });
};

const skippedReasonTest = (): void => {
  it("narrows skipped verdicts to a SkipReason", () => {
    const skipped: FileVerdict = {
      path: "sub",
      verdict: "skipped",
      reason: "submodule",
      findingIds: [],
    };
    expectTypeOf(reasonOf).returns.toEqualTypeOf<SkipReason | undefined>();
    expect(reasonOf(skipped)).toBe("submodule");
    expect(reasonOf({ path: "x", verdict: "clean", findingIds: [] })).toBeUndefined();
  });
};

const errorCodeTest = (): void => {
  it("narrows error verdicts to a detector code", () => {
    const errored: FileVerdict = {
      path: "src/x.ts",
      verdict: "error",
      code: "pi-timeout",
      findingIds: [],
    };
    expect(codeOf(errored)).toBe("pi-timeout");
    expect(codeOf({ path: "x", verdict: "flagged", findingIds: ["f"] })).toBeUndefined();
  });
};

const verdictTypeTest = (): void => {
  it("exposes the status union as Verdict", () => {
    expectTypeOf<Verdict>().toEqualTypeOf<"flagged" | "clean" | "error" | "skipped">();
  });
};

describe("FileVerdict", () => {
  roundTripVerdictsTest();
  skippedReasonTest();
  errorCodeTest();
  verdictTypeTest();
});

describe("PiPathStatus and PiPathReason", () => {
  it("accepts only the stable report states and safe reason codes", () => {
    expect(isPiPathStatus("not-selected")).toBe(true);
    expect(isPiPathStatus("technical-skip")).toBe(true);
    expect(isPiPathStatus("clean")).toBe(false);
    expect(isPiPathReason("laya-threshold")).toBe(true);
    expect(isPiPathReason("invalid-review-set")).toBe(true);
    expect(isPiPathReason("raw model explanation")).toBe(false);
  });
});

describe("Pi reason lists", () => {
  it("keeps the selection reasons as the head of the path reasons", () => {
    // The two lists share their literals: a new selection reason must land
    // in the path list too, in the same order.
    expect(PI_PATH_REASONS.slice(0, PI_SELECTION_REASONS.length)).toEqual([
      ...PI_SELECTION_REASONS,
    ]);
  });
});
