// Tests for Pi coverage, provenance and review evidence shown by the viewer.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FileDrawer } from "../files/file-drawer.js";
import { FindingDetails } from "../findings/finding/finding-details.js";
import type {
  PiCoverageSummary,
  PiProvenanceSummary,
  ViewerFile,
  ViewerFinding,
} from "../model/report-data.js";
import { CatalogSummary } from "./catalog-summary.js";

afterEach(cleanup);

const personalFile: ViewerFile = {
  path: "src/person.ts",
  verdict: "flagged",
  findingIds: ["f1"],
  piStatus: "not-selected",
  piReason: "pi-not-selected",
};

const reviewedFinding = {
  id: "f1",
  paths: [personalFile.path],
  kind: "personal-data",
  detectors: ["agw"],
  severity: "medium",
  excerpt: "person…data [17]",
  confidence: "medium",
  detectorVersion: "agw@1",
  piReviews: [
    {
      sourceId: "agw:source-1",
      findingId: "f1",
      sourceDetector: "agw",
      verdict: "uncertain",
      reason: "insufficient-evidence",
      span: { startLine: 12, endLine: 13 },
      provenance: {
        providerId: "gateway",
        modelId: "model-a",
        modelRevision: "unknown",
        routeFingerprint: "server-fingerprint",
        detectorVersion: "pi@1",
        contractVersion: "pi-review-v1",
      },
    },
  ],
} as unknown as ViewerFinding;

const triageCoverage: PiCoverageSummary = {
  mode: "triage",
  threshold: 0.3,
  eligible: 3,
  selected: 1,
  checked: 0,
  notSelected: 2,
  errors: 0,
  technicalSkipped: 1,
  calls: 0,
};

const modelProvenance: PiProvenanceSummary = {
  providerId: "gateway",
  modelId: "model-a",
  modelRevision: "unknown",
  routeFingerprint: "route-fingerprint",
  detectorVersion: "pi@1",
  contractVersion: "pi-review-v1",
};

const fullCoverage: PiCoverageSummary = {
  mode: "full",
  eligible: 100,
  selected: 100,
  checked: 22,
  notSelected: 0,
  errors: 0,
  technicalSkipped: 78,
  calls: 22,
};

const fullCoverageLabels = [
  "Eligible: 100",
  "Selected: 100",
  "Checked: 22",
  "Not selected: 0",
  "Errors: 0",
  "Technical skips: 78",
  "Pi calls: 22",
];

const untrustedReasonFile = {
  path: "src/secret.ts",
  verdict: "clean",
  findingIds: [],
  piStatus: "error",
  piReason: "token=synthetic-secret",
} as unknown as ViewerFile;

const untrustedReviewFinding = {
  id: "f1",
  paths: ["src/secret.ts"],
  kind: "personal-data",
  detectors: ["agw"],
  severity: "medium",
  excerpt: "masked excerpt",
  confidence: "medium",
  detectorVersion: "agw@1",
  piReviews: [
    {
      sourceId: "agw:source-1",
      findingId: "f1",
      sourceDetector: "agw",
      verdict: "uncertain",
      reason: "token=synthetic-secret",
      span: { startLine: 3, endLine: 3 },
      provenance: {
        providerId: "gateway",
        modelId: "model-a",
        modelRevision: "unknown",
        routeFingerprint: "route-fingerprint",
        detectorVersion: "pi@1",
        contractVersion: "pi-review-v1",
      },
    },
  ],
} as unknown as ViewerFinding;

const invalidThresholds = [
  undefined,
  null,
  "0.3",
  {},
  Number.NaN,
  Number.POSITIVE_INFINITY,
  -0.1,
  1.1,
];

const validThresholds = [0, 0.3, 1];

const renderPiEvidence = (): void => {
  render(
    <>
      <CatalogSummary
        files={[personalFile]}
        findings={[]}
        piCoverage={triageCoverage}
        piProvenance={modelProvenance}
      />
      <FileDrawer
        file={personalFile}
        findings={[reviewedFinding]}
        excerptMode="masked"
        onClose={vi.fn()}
      />
    </>,
  );
};

const checkSummaryEvidence = (): void => {
  const summary = screen.getByRole("region", { name: "catalog summary" });
  expect(within(summary).getByText("Pi mode: triage")).toBeDefined();
  expect(within(summary).getByLabelText("Pi mode: triage")).toBeDefined();
  expect(within(summary).getByText("Not selected: 2")).toBeDefined();
  expect(within(summary).getByText("Pi calls: 0")).toBeDefined();
  const provenance = within(summary).getByLabelText("Pi model provenance");
  expect(within(provenance).getByText("model-a")).toBeDefined();
  expect(within(provenance).getAllByText("unknown")).toHaveLength(1);
};

const checkReviewEvidence = (): void => {
  expect(screen.getByText("Pi not selected")).toBeDefined();
  expect(screen.getByText("Not selected for Pi review")).toBeDefined();
  expect(screen.getByRole("heading", { name: "Pi Reviews" })).toBeDefined();
  expect(screen.getByText(/uncertain · AGW privacy service/)).toBeDefined();
  expect(screen.getByText("agw:source-1")).toBeDefined();
  expect(screen.getByText("Insufficient evidence")).toBeDefined();
  expect(screen.getAllByText("unknown")).toHaveLength(2);
  expect(screen.queryByText(/rationale|probability/i)).toBeNull();
};

const testPiSelectionAndReviews = (): void => {
  renderPiEvidence();
  checkSummaryEvidence();
  checkReviewEvidence();
};

const testFullModeCounts = (): void => {
  render(<CatalogSummary files={[]} findings={[]} piCoverage={fullCoverage} />);
  const summary = screen.getByRole("region", { name: "catalog summary" });
  const pi = within(summary).getByLabelText("Pi mode: full");
  expect(within(pi).getByText("Pi mode: full")).toBeDefined();
  fullCoverageLabels.forEach((count) => {
    expect(within(pi).getByText(count)).toBeDefined();
  });
  expect(within(pi).queryByText(/full coverage/i)).toBeNull();
};

const testUntrustedPiReason = (): void => {
  render(
    <FileDrawer file={untrustedReasonFile} findings={[]} excerptMode="masked" onClose={vi.fn()} />,
  );
  expect(screen.getByText("Unknown Pi reason")).toBeDefined();
  expect(screen.queryByText("token=synthetic-secret")).toBeNull();
};

const testUntrustedReviewReason = (): void => {
  render(<FindingDetails finding={untrustedReviewFinding} excerptMode="masked" />);
  expect(screen.getByText("Unknown Pi review reason")).toBeDefined();
  expect(screen.queryByText("token=synthetic-secret")).toBeNull();
};

const testUnknownPinHint = (): void => {
  render(
    <CatalogSummary
      files={[]}
      findings={[]}
      piProvenance={{
        providerId: "gateway",
        modelId: "model-a",
        modelRevision: "unknown",
        routeFingerprint: "route-fingerprint",
        detectorVersion: "pi@1",
        contractVersion: "pi-review-v1",
      }}
    />,
  );
  const summary = screen.getByRole("region", { name: "catalog summary" });
  expect(within(summary).getByLabelText("Pi pin status").textContent).toMatch(
    /not pinned.*routeFingerprint/s,
  );
};

const testInvalidThreshold = (threshold: unknown): void => {
  const coverage = {
    mode: "triage",
    eligible: 1,
    selected: 1,
    checked: 1,
    notSelected: 0,
    errors: 0,
    technicalSkipped: 0,
    calls: 1,
    threshold,
  } as unknown as PiCoverageSummary;
  render(<CatalogSummary files={[]} findings={[]} piCoverage={coverage} />);
  expect(screen.getByText("Triage threshold: unknown")).toBeDefined();
  expect(screen.getByText("Checked: 1")).toBeDefined();
};

const testValidThreshold = (threshold: number): void => {
  const coverage: PiCoverageSummary = {
    mode: "triage",
    eligible: 1,
    selected: 1,
    checked: 1,
    notSelected: 0,
    errors: 0,
    technicalSkipped: 0,
    calls: 1,
    threshold,
  };
  render(<CatalogSummary files={[]} findings={[]} piCoverage={coverage} />);
  expect(screen.getByText(`Triage threshold: ${threshold.toFixed(2)}`)).toBeDefined();
};

describe("analysis evidence", () => {
  it("keeps Pi selection separate and shows safe reviews", testPiSelectionAndReviews);

  it(
    "labels full as the Pi mode when a stopped scan checked only part of its selection",
    testFullModeCounts,
  );

  it("does not render an untrusted Pi reason from a standalone report", testUntrustedPiReason);

  it(
    "does not render an untrusted Pi review reason from a standalone report",
    testUntrustedReviewReason,
  );
});

describe("pin status summary", () => {
  it("shows a Pi pinning hint for an unknown revision", testUnknownPinHint);
});

describe("legacy triage threshold", () => {
  it.each(invalidThresholds)(
    "keeps the summary readable for an invalid threshold: %s",
    testInvalidThreshold,
  );
  it.each(validThresholds)("formats a valid threshold: %s", testValidThreshold);
});
