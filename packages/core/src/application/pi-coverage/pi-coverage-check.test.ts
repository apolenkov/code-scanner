import { describe, expect, it } from "vitest";

import type { FileVerdict } from "../../domain/baseline/verdict.js";
import type { PiCoverageSummary } from "../scan-stream-control/scan-types.js";
import { piCoverageMatchesPaths } from "./pi-coverage-check.js";

const excluded = {
  piStatus: "technical-skip",
  piReason: "file-excluded",
} as const;

// One path per Pi state, plus the three read-phase exclusions the
// scan-orchestration-pi spec keeps outside the counters: a skipped binary
// pseudo-group, a binary pseudo-group flagged by oss and a symlink.
const FILES: readonly FileVerdict[] = [
  {
    path: "checked.ts",
    verdict: "clean",
    findingIds: [],
    piStatus: "checked",
    piReason: "laya-threshold",
    piSelectionReason: "laya-threshold",
  },
  {
    path: "cold.ts",
    verdict: "skipped",
    reason: "pi-not-selected",
    findingIds: [],
    piStatus: "not-selected",
    piReason: "pi-not-selected",
  },
  {
    path: "capped.ts",
    verdict: "skipped",
    reason: "detector-skip",
    findingIds: [],
    piStatus: "technical-skip",
    piReason: "pi-file-cap",
    piSelectionReason: "first-phase-uncertain",
  },
  {
    path: "blob.bin",
    verdict: "skipped",
    reason: "binary",
    findingIds: [],
    ...excluded,
  },
  {
    path: "secret.bin",
    verdict: "flagged",
    findingIds: ["finding-1"],
    ...excluded,
  },
  {
    path: "link.ts",
    verdict: "skipped",
    reason: "symlink",
    findingIds: [],
    ...excluded,
  },
];

const COVERAGE: PiCoverageSummary = {
  mode: "triage",
  threshold: 0.3,
  eligible: 3,
  selected: 2,
  checked: 1,
  notSelected: 1,
  errors: 0,
  technicalSkipped: 1,
  calls: 1,
};

const DOUBLE_STATE_FILES = [
  {
    path: "double.ts",
    verdict: "skipped",
    reason: "detector-skip",
    findingIds: [],
    piStatus: "not-selected",
    piReason: "pi-not-selected",
    piSelectionReason: "laya-threshold",
  },
  {
    path: "lone.ts",
    verdict: "clean",
    findingIds: [],
    piStatus: "checked",
    piReason: "laya-threshold",
  },
] as const;

const FULL_COVERAGE: PiCoverageSummary = {
  mode: "full",
  eligible: 2,
  selected: 1,
  checked: 1,
  notSelected: 1,
  errors: 0,
  technicalSkipped: 0,
  calls: 0,
};

describe("piCoverageMatchesPaths", () => {
  it("accepts counters that leave read-phase exclusions out", () => {
    expect(piCoverageMatchesPaths(COVERAGE, FILES, 1)).toBe(true);
  });
  it.each([
    ["notSelected counts an exclusion", { notSelected: 2, eligible: 4 }],
    ["technicalSkipped counts an exclusion", { technicalSkipped: 2 }],
    ["eligible disagrees with the paths", { eligible: 4, notSelected: 2 }],
    ["selected disagrees with the paths", { selected: 1, checked: 0 }],
    ["eligible is not selected + notSelected", { eligible: 2 }],
    ["calls exceed selected", { calls: 3 }],
    ["a count is not a safe integer", { errors: 0.5 }],
    ["a count is negative", { errors: -1 }],
  ])("rejects coverage where %s", (_case, patch) => {
    const coverage = { ...COVERAGE, ...patch };
    expect(piCoverageMatchesPaths(coverage, FILES, coverage.calls)).toBe(false);
  });
  it("rejects calls that differ from the recorded Pi usage", () => {
    expect(piCoverageMatchesPaths(COVERAGE, FILES, 2)).toBe(false);
  });
  it("rejects an eligible path without a Pi state", () => {
    const files = [...FILES, { path: "bare.ts", verdict: "clean", findingIds: [] } as const];
    const coverage = { ...COVERAGE, eligible: 4 };
    expect(piCoverageMatchesPaths(coverage, files, 1)).toBe(false);
  });
});

describe("piCoverageMatchesPaths (part 2)", () => {
  it("rejects a stamped path without a Pi reason (writer/export single rule)", () => {
    const files = [
      {
        path: "reasonless.ts",
        verdict: "clean",
        findingIds: [],
        piStatus: "checked",
        piSelectionReason: "laya-threshold",
      } as const,
    ];
    const coverage: PiCoverageSummary = {
      mode: "full",
      eligible: 1,
      selected: 1,
      checked: 1,
      notSelected: 0,
      errors: 0,
      technicalSkipped: 0,
      calls: 1,
    };
    expect(piCoverageMatchesPaths(coverage, files, 1)).toBe(false);
  });
});

describe("piCoverageMatchesPaths (part 3)", () => {
  it.each([
    ["carries a selection reason", { ...excluded, piSelectionReason: "agw-oss-finding" }],
    ["is not a technical skip", { piStatus: "not-selected", piReason: "file-excluded" }],
  ] as const)("rejects an excluded path that %s", (_case, state) => {
    const files = [
      ...FILES,
      {
        path: "odd.bin",
        verdict: "skipped",
        reason: "size",
        findingIds: [],
        ...state,
      } as const,
    ];
    expect(piCoverageMatchesPaths(COVERAGE, files, 1)).toBe(false);
  });
});

describe("piCoverageMatchesPaths (part 4)", () => {
  it("rejects a path that is both selected and not-selected", () => {
    expect(piCoverageMatchesPaths(FULL_COVERAGE, DOUBLE_STATE_FILES, 0)).toBe(false);
  });
});
