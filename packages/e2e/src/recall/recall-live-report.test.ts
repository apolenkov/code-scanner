import { describe, expect, it } from "vitest";

import { parseLiveReport } from "./recall-live-report.js";

const findingsJson = JSON.stringify({
  files: [],
  findings: [
    {
      detectors: ["oss", "pi"],
      kind: "person-name",
      paths: ["a.ts", "b.ts"],
      span: { startLine: 2, endLine: 3 },
    },
    { detectors: ["pi"], kind: "confidentiality-marker", paths: ["c.ts"] },
  ],
});

const summaryJson = JSON.stringify({
  exitReason: "completed",
  piCoverage: { checked: 7, eligible: 9, notSelected: 1, errors: 1 },
  piProvenance: { modelId: "m-1", modelRevision: "r-2", detectorVersion: "d" },
  piGate: { status: { enabled: false, reason: "no-address" } },
});

describe("parseLiveReport", () => {
  it("keeps what the matcher reads and the run facts", () => {
    const report = parseLiveReport(findingsJson, summaryJson);
    expect(report.exitReason).toBe("completed");
    expect(report.piChecked).toBe(7);
    expect(report.findings).toEqual([
      {
        detectors: ["oss", "pi"],
        kind: "person-name",
        paths: ["a.ts", "b.ts"],
        span: { startLine: 2, endLine: 3 },
      },
      { detectors: ["pi"], kind: "confidentiality-marker", paths: ["c.ts"] },
    ]);
    expect(report.facts).toContain("model=m-1@r-2");
    expect(report.facts).toContain("errors=1");
  });

  it("rejects a malformed findings file instead of reading zero findings", () => {
    expect(() => parseLiveReport("{}", summaryJson)).toThrow(/findings/);
  });
});
