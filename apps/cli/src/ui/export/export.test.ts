import { afterEach, describe, it, vi } from "vitest";

import { cleanupFixtures } from "../../test-utils/ui-api/ui-export.fixture.js";
import {
  exportDisabledHistoricalScan,
  exportInconsistentPiCoverageRejected,
  exportLegacyPiScanRejected,
  exportMissingPiEvidenceRejected,
  exportModelAttempts,
  exportReadExclusionsPiCoverage,
  exportRebuiltPiEvidence,
  exportWidePiProvenanceRejected,
  legacyPiValidationCases,
} from "./export-test/pi-export-scenarios.fixture.js";

vi.mock("@codescan/report", async (importOriginal) =>
  (await import("../../test-utils/ui-api/ui-export-mocks.fixture.js")).reportMock(importOriginal),
);

vi.mock("../../viewer-template.js", async () =>
  (await import("../../test-utils/ui-api/ui-export-mocks.fixture.js")).viewerTemplateMock(),
);

afterEach(cleanupFixtures);

describe("exportReport", () => {
  it("preserves model invocation attempts separately from checked groups", async () => {
    await exportModelAttempts();
  });

  it("rebuilds Pi coverage, provenance, timings and per-file Pi evidence", async () => {
    await exportRebuiltPiEvidence();
  });

  it("rejects a Pi-enabled scan with missing Pi evidence safely", async () => {
    await exportMissingPiEvidenceRejected();
  });

  it("rejects Pi coverage that disagrees with persisted per-file statuses", async () => {
    await exportInconsistentPiCoverageRejected();
  });

  it("keeps read-phase exclusions out of the exported Pi counters", async () => {
    await exportReadExclusionsPiCoverage();
  });

  it.each([...legacyPiValidationCases()])(
    "rejects a scan recorded before the fix with %s",
    async (_case, seed) => {
      await exportLegacyPiScanRejected(seed);
    },
  );

  it("rejects persisted Pi provenance carrying unexpected keys", async () => {
    await exportWidePiProvenanceRejected();
  });

  it("fills only the zero Pi block for a disabled historical scan and drops the legacy Laya data", async () => {
    await exportDisabledHistoricalScan();
  });
});
