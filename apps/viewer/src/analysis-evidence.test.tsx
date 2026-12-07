import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CatalogSummary } from "./catalog-summary.js";
import { FileDrawer } from "./file-drawer.js";
import { FindingDetails } from "./finding-details.js";
import type {
  PiCoverageSummary,
  PiProvenanceSummary,
  ViewerFile,
  ViewerFinding,
} from "./report-data.js";

afterEach(cleanup);

describe("analysis evidence", () => {
  it("keeps Pi selection separate and shows safe reviews", () => {
    const file: ViewerFile = {
      path: "src/person.ts",
      verdict: "flagged",
      findingIds: ["f1"],
      piStatus: "not-selected",
      piReason: "pi-not-selected",
    };
    const finding = {
      id: "f1",
      paths: [file.path],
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
    const piCoverage: PiCoverageSummary = {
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
    const piProvenance: PiProvenanceSummary = {
      providerId: "gateway",
      modelId: "model-a",
      modelRevision: "unknown",
      routeFingerprint: "route-fingerprint",
      detectorVersion: "pi@1",
      contractVersion: "pi-review-v1",
    };

    render(
      <>
        <CatalogSummary
          files={[file]}
          findings={[]}
          piCoverage={piCoverage}
          piProvenance={piProvenance}
        />
        <FileDrawer
          file={file}
          findings={[finding]}
          excerptMode="masked"
          onClose={vi.fn()}
        />
      </>,
    );

    const summary = screen.getByRole("region", { name: "catalog summary" });
    expect(within(summary).getByText("Pi mode: triage")).toBeDefined();
    expect(within(summary).getByLabelText("Pi mode: triage")).toBeDefined();
    expect(within(summary).getByText("Not selected: 2")).toBeDefined();
    expect(within(summary).getByText("Pi calls: 0")).toBeDefined();
    const provenance = within(summary).getByLabelText("Pi model provenance");
    expect(within(provenance).getByText("model-a")).toBeDefined();
    expect(within(provenance).getAllByText("unknown")).toHaveLength(1);
    expect(screen.getByText("Pi not selected")).toBeDefined();
    expect(screen.getByText("Not selected for Pi review")).toBeDefined();
    expect(screen.getByRole("heading", { name: "Pi Reviews" })).toBeDefined();
    expect(screen.getByText(/uncertain · AGW privacy service/)).toBeDefined();
    expect(screen.getByText("agw:source-1")).toBeDefined();
    expect(screen.getByText("Insufficient evidence")).toBeDefined();
    expect(screen.getAllByText("unknown")).toHaveLength(2);
    expect(screen.queryByText(/rationale|probability/i)).toBeNull();
  });

  it("labels full as the Pi mode when a stopped scan checked only part of its selection", () => {
    render(
      <CatalogSummary
        files={[]}
        findings={[]}
        piCoverage={{
          mode: "full",
          eligible: 100,
          selected: 100,
          checked: 22,
          notSelected: 0,
          errors: 0,
          technicalSkipped: 78,
          calls: 22,
        }}
      />,
    );

    const summary = screen.getByRole("region", { name: "catalog summary" });
    const pi = within(summary).getByLabelText("Pi mode: full");
    expect(within(pi).getByText("Pi mode: full")).toBeDefined();
    for (const count of [
      "Eligible: 100",
      "Selected: 100",
      "Checked: 22",
      "Not selected: 0",
      "Errors: 0",
      "Technical skips: 78",
      "Pi calls: 22",
    ]) {
      expect(within(pi).getByText(count)).toBeDefined();
    }
    expect(within(pi).queryByText(/full coverage/i)).toBeNull();
  });

  it("does not render an untrusted Pi reason from a standalone report", () => {
    const file = {
      path: "src/secret.ts",
      verdict: "clean",
      findingIds: [],
      piStatus: "error",
      piReason: "token=synthetic-secret",
    } as unknown as ViewerFile;

    render(
      <FileDrawer
        file={file}
        findings={[]}
        excerptMode="masked"
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText("Unknown Pi reason")).toBeDefined();
    expect(screen.queryByText("token=synthetic-secret")).toBeNull();
  });

  it("does not render an untrusted Pi review reason from a standalone report", () => {
    const finding = {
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

    render(<FindingDetails finding={finding} excerptMode="masked" />);

    expect(screen.getByText("Unknown Pi review reason")).toBeDefined();
    expect(screen.queryByText("token=synthetic-secret")).toBeNull();
  });
});

describe("gate status summary", () => {
  it("states the gate model, pin and usage next to the Pi counters", () => {
    render(
      <CatalogSummary
        files={[]}
        findings={[]}
        piCoverage={{
          mode: "full",
          eligible: 10,
          selected: 7,
          checked: 7,
          notSelected: 3,
          errors: 0,
          technicalSkipped: 0,
          calls: 7,
        }}
        piGate={{
          status: {
            enabled: true,
            reason: "enabled",
            model: "kev-4b",
            revision: "jaredpalmer/kev-4b",
            threshold: 0.2,
          },
          usage: { calls: 10, input: 3000, output: 40 },
        }}
      />,
    );
    const summary = screen.getByRole("region", { name: "catalog summary" });
    expect(within(summary).getByText("Not selected: 3")).toBeDefined();
    const gate = within(summary).getByLabelText("Pi gate status");
    expect(gate.textContent).toContain("on");
    expect(gate.textContent).toContain("kev-4b");
    expect(gate.textContent).toContain("jaredpalmer/kev-4b");
    expect(gate.textContent).toContain("0.20");
    expect(gate.textContent).toContain("10");
  });

  it("states the reason for a gate that never ran", () => {
    render(
      <CatalogSummary
        files={[]}
        findings={[]}
        selectedStreams={["oss", "pi"]}
        piGate={{ status: { enabled: false, reason: "probe-failed" } }}
      />,
    );
    const gate = screen.getByLabelText("Pi gate status");
    expect(gate.textContent).toContain("off");
    expect(gate.textContent).toContain("probe-failed");
  });

  it("shows no gate line for a scan that did not select Pi", () => {
    render(
      <CatalogSummary
        files={[]}
        findings={[]}
        coverage={{ oss: { checked: 3, skipped: 0, errors: 0 } }}
        piGate={{ status: { enabled: false, reason: "no-address" } }}
      />,
    );
    expect(screen.queryByLabelText("Pi gate status")).toBeNull();
    expect(screen.queryByText(/no-address/)).toBeNull();
  });

  it("keeps the gate line when Pi has coverage in the report", () => {
    render(
      <CatalogSummary
        files={[]}
        findings={[]}
        coverage={{ pi: { checked: 2, skipped: 0, errors: 0 } }}
        piGate={{ status: { enabled: false, reason: "no-address" } }}
      />,
    );
    expect(screen.getByLabelText("Pi gate status").textContent).toContain(
      "no-address",
    );
  });

  it("shows no gate line when the selected streams exclude Pi and the gate is off", () => {
    render(
      <CatalogSummary
        files={[]}
        findings={[]}
        selectedStreams={["oss"]}
        piGate={{ status: { enabled: false, reason: "no-address" } }}
      />,
    );
    expect(screen.queryByLabelText("Pi gate status")).toBeNull();
  });

  it("keeps the gate line for explicit streams without Pi when the gate is on", () => {
    render(
      <CatalogSummary
        files={[]}
        findings={[]}
        selectedStreams={["oss"]}
        piGate={{ status: { enabled: true, reason: "enabled" } }}
      />,
    );
    expect(screen.getByLabelText("Pi gate status").textContent).toContain("on");
  });

  it("keeps the gate line for explicit streams without Pi when Pi has coverage", () => {
    render(
      <CatalogSummary
        files={[]}
        findings={[]}
        selectedStreams={["oss"]}
        coverage={{ pi: { checked: 2, skipped: 0, errors: 0 } }}
        piGate={{ status: { enabled: false, reason: "no-address" } }}
      />,
    );
    expect(screen.getByLabelText("Pi gate status").textContent).toContain(
      "no-address",
    );
  });

  it("keeps the gate line when the gate is on", () => {
    render(
      <CatalogSummary
        files={[]}
        findings={[]}
        piGate={{ status: { enabled: true, reason: "enabled" } }}
      />,
    );
    expect(screen.getByLabelText("Pi gate status").textContent).toContain("on");
  });

  it("renders no gate line when the run had no gate at all", () => {
    render(<CatalogSummary files={[]} findings={[]} />);
    expect(screen.queryByLabelText("Pi gate status")).toBeNull();
  });
});

describe("pin status summary", () => {
  it("shows a Pi pinning hint for an unknown revision", () => {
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
  });
});

describe("legacy triage threshold", () => {
  it.each([
    undefined,
    null,
    "0.3",
    {},
    Number.NaN,
    Number.POSITIVE_INFINITY,
    -0.1,
    1.1,
  ])("keeps the summary readable for an invalid threshold: %s", (threshold) => {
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
  });
  it.each([0, 0.3, 1])("formats a valid threshold: %s", (threshold) => {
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
    expect(
      screen.getByText(`Triage threshold: ${threshold.toFixed(2)}`),
    ).toBeDefined();
  });
});
