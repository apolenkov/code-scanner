import { describe, expect, it } from "vitest";

import type { FileVerdict } from "../domain/verdict.js";
import type { PiReportData } from "./scan-orchestrator.js";

describe("PiReportData", () => {
  it("round-trips aggregate coverage and per-path Pi state independently", () => {
    const file: FileVerdict = {
      path: "src/a.ts",
      verdict: "clean",
      findingIds: [],
      piStatus: "not-selected",
      piReason: "pi-not-selected",
    };
    const report: PiReportData = {
      piCoverage: {
        mode: "triage",
        threshold: 0.3,
        eligible: 1,
        selected: 0,
        checked: 0,
        notSelected: 1,
        errors: 0,
        technicalSkipped: 0,
        calls: 0,
      },
      piProvenance: {
        providerId: "unknown",
        modelId: "alias",
        modelRevision: "unknown",
        routeFingerprint: "unknown",
        detectorVersion: "pi@test",
        contractVersion: "pi-review-v1",
      },
    };

    expect(JSON.parse(JSON.stringify({ ...report, files: [file] }))).toEqual({
      ...report,
      files: [file],
    });
  });
});
