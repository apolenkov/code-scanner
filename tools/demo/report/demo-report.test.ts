// Tests for demo report validation and summary projection.
import { describe, expect, it } from "vitest";

import { assertStableDemoModels, summarizeDemoRun } from "./demo-report.js";

const paths = Array.from({ length: 26 }, (_, index) => `file-${String(index)}.txt`);
const pathHashes = Object.fromEntries(
  paths.map((path, index) => [path, index < 2 ? "duplicate-sha" : `sha-${String(index)}`]),
);

const fullFiles = () =>
  paths.map((path, index) => ({
    path,
    verdict: index < 2 ? "flagged" : "clean",
    piStatus: "checked",
    piSelectionReason: "full-mode",
  }));

const fullFindings = () => [
  {
    id: "fio-1",
    paths: [paths[0]],
    kind: "person-name",
    severity: "medium",
    detectors: ["oss"],
    engines: ["fio"],
    excerpt: "must not be copied into comparison output",
    piReviews: [{ sourceId: "fio-1", verdict: "confirm", modelRevision: "unknown" }],
  },
  {
    id: "gitleaks-1",
    paths: [paths[1]],
    kind: "credential",
    severity: "high",
    detectors: ["oss"],
    engines: ["gitleaks"],
  },
];

const fullSummary = () => ({
  exitReason: "completed",
  counts: { files: 26, findings: 2 },
  coverage: Object.fromEntries(
    ["agw", "oss"].map((stream) => [stream, { checked: 26, skipped: 0, errors: 0 }]),
  ),
  usage: { piTokens: { input: 10, output: 5 }, piCalls: 25 },
  detectorVersions: ["pi@test"],
  configHash: "demo-config",
});

const fullFindingsDocument = () => ({
  schemaVersion: 2,
  piCoverage: {
    mode: "full",
    eligible: 26,
    selected: 26,
    checked: 26,
    notSelected: 0,
    errors: 0,
    technicalSkipped: 0,
    calls: 25,
  },
  piProvenance: {
    providerId: "gateway",
    modelId: "model-a",
    modelRevision: "unknown",
    routeFingerprint: "unknown",
    detectorVersion: "pi@test",
    contractVersion: "pi-review-v1",
  },
  files: fullFiles(),
  findings: fullFindings(),
});

const fullReports = () => ({
  summary: fullSummary(),
  findingsDocument: fullFindingsDocument(),
});

const localReports = (eligible: number) => ({
  summary: {
    exitReason: "completed",
    counts: { files: 26, findings: 0 },
    coverage: { oss: { checked: 26, skipped: 0, errors: 0 } },
    usage: { piTokens: { input: 0, output: 0 }, piCalls: 0 },
  },
  findingsDocument: {
    schemaVersion: 2,
    // findings.json schema v2 always carries the coverage block;
    // an OSS-only run keeps every Pi counter at zero.
    piCoverage: {
      mode: "full",
      eligible,
      selected: 0,
      checked: 0,
      notSelected: 0,
      errors: 0,
      technicalSkipped: 0,
      calls: 0,
    },
    piProvenance: null,
    files: paths.map((path) => ({ path, verdict: "clean" })),
    findings: [],
  },
});

const baseInput = (reports: { readonly summary: unknown; readonly findingsDocument: unknown }) => ({
  mode: "full" as const,
  gitSha: "before-sha",
  expectedPaths: paths,
  contentGroupCount: 25,
  pathHashes,
  summary: reports.summary,
  findingsDocument: reports.findingsDocument,
});

const withCoverage = (
  reports: ReturnType<typeof fullReports>,
  coverage: Record<string, unknown>,
) => ({
  ...reports,
  findingsDocument: {
    ...reports.findingsDocument,
    piCoverage: { ...reports.findingsDocument.piCoverage, ...coverage },
  },
});

const withFiles = (
  reports: ReturnType<typeof fullReports>,
  files: readonly Record<string, unknown>[],
) => ({
  ...reports,
  findingsDocument: { ...reports.findingsDocument, files },
});

const withSummaryUsage = (
  reports: ReturnType<typeof fullReports>,
  usage: Record<string, unknown>,
) => ({
  ...reports,
  summary: { ...reports.summary, usage },
});

const statusFiles = (reports: ReturnType<typeof fullReports>, change: Record<string, unknown>) =>
  reports.findingsDocument.files.map((file, index) =>
    index === 2 ? { ...file, ...change } : file,
  );

describe("summarizeDemoRun hash validation", () => {
  it("rejects a missing checked-path hash even when calls hide the missing group", () => {
    const reports = fullReports();
    const incompleteHashes = Object.fromEntries(
      Object.entries(pathHashes).filter(([path]) => path !== "file-25.txt"),
    );
    const hidden = withSummaryUsage(withCoverage(reports, { calls: 24 }), {
      ...reports.summary.usage,
      piCalls: 24,
    });
    expect(() => summarizeDemoRun({ ...baseInput(hidden), pathHashes: incompleteHashes })).toThrow(
      "demo checked Pi file is missing its content-group hash",
    );
  });
});

describe("summarizeDemoRun full coverage", () => {
  it("preserves full Pi coverage and model assessments", () => {
    const result = summarizeDemoRun({
      ...baseInput(fullReports()),
      requireOssHits: true,
      requirePiCall: true,
    });

    expect(result.piCoverage).toMatchObject({
      eligible: 26,
      checked: 26,
      notSelected: 0,
      calls: 25,
    });
    expect(result).not.toHaveProperty("layaAssessments");
    expect(result.files.find((file) => file.path === paths[2])).toMatchObject({
      path: paths[2],
      piStatus: "checked",
      piSelectionReason: "full-mode",
    });
    expect(result.piProvenance).toMatchObject({ modelRevision: "unknown" });
    expect(result.sources).toEqual({
      detectors: { oss: 2 },
      engines: { fio: 1, gitleaks: 1 },
    });
    expect(result.findings[0]).not.toHaveProperty("excerpt");
    expect(() => {
      assertStableDemoModels(result, result);
    }).not.toThrow();
  });
});

describe("summarizeDemoRun OSS engines", () => {
  it.each(["fio", "gitleaks"])(
    "requires the %s engine only when OSS hits are requested",
    (missingEngine) => {
      const reports = fullReports();
      const input = {
        ...baseInput(reports),
        findingsDocument: {
          ...reports.findingsDocument,
          findings: reports.findingsDocument.findings.filter(
            (finding) => !finding.engines.includes(missingEngine),
          ),
        },
      };
      expect(() => summarizeDemoRun({ ...input, requireOssHits: true })).toThrow(
        "demo findings do not confirm both FIO and Gitleaks engines",
      );
      expect(() => summarizeDemoRun({ ...input, requireOssHits: false })).not.toThrow();
    },
  );
});

describe("summarizeDemoRun model stability", () => {
  it("rejects model changes between the two demo scans", () => {
    const before = summarizeDemoRun(baseInput(fullReports()));
    const changedPi = {
      ...before,
      piProvenance: { ...before.piProvenance, modelRevision: "revision-2" },
    };
    expect(() => {
      assertStableDemoModels(before, changedPi);
    }).toThrow("demo Pi model provenance changed");
  });
});

describe("summarizeDemoRun Pi statuses", () => {
  it("rejects a Pi technical skip instead of treating it as checked", () => {
    const reports = fullReports();
    const updated = withCoverage(reports, { checked: 25, technicalSkipped: 1, calls: 25 });
    const findingsDocument = {
      ...updated.findingsDocument,
      files: statusFiles(reports, {
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
        piSelectionReason: "full-mode",
      }),
    };
    expect(() => summarizeDemoRun({ ...baseInput(updated), findingsDocument })).toThrow(
      "contains an error or technical skip",
    );
  });
});

describe("summarizeDemoRun Pi errors", () => {
  it("rejects a Pi error while preserving its selection cause", () => {
    const reports = fullReports();
    const updated = withCoverage(reports, { checked: 25, errors: 1, calls: 25 });
    const findingsDocument = {
      ...updated.findingsDocument,
      files: statusFiles(reports, {
        piStatus: "error",
        piReason: "pi-error",
        piSelectionReason: "full-mode",
      }),
    };
    expect(() => summarizeDemoRun({ ...baseInput(updated), findingsDocument })).toThrow(
      "contains an error or technical skip",
    );
  });
});

describe("summarizeDemoRun not-selected status", () => {
  it("rejects not-selected status without its safe reason code", () => {
    const reports = fullReports();
    const findingsDocument = {
      ...reports.findingsDocument,
      files: statusFiles(reports, { piStatus: "not-selected", piReason: undefined }),
    };
    expect(() => summarizeDemoRun({ ...baseInput(reports), findingsDocument })).toThrow(
      "pi-not-selected reason",
    );
  });

  it("does not attach a Pi selection reason to not-selected files", () => {
    const reports = fullReports();
    const findingsDocument = {
      ...reports.findingsDocument,
      files: statusFiles(reports, {
        piStatus: "not-selected",
        piReason: "pi-not-selected",
      }),
    };
    expect(() => summarizeDemoRun({ ...baseInput(reports), findingsDocument })).toThrow(
      "not-selected Pi files cannot carry a selection reason",
    );
  });
});

describe("summarizeDemoRun selection and tokens", () => {
  it("requires full mode to select every eligible path", () => {
    const reports = fullReports();
    expect(() =>
      summarizeDemoRun({
        ...baseInput(reports),
        gitSha: "full-sha",
        findingsDocument: withCoverage(reports, {
          selected: 25,
          checked: 25,
          notSelected: 1,
        }).findingsDocument,
      }),
    ).toThrow("full-Pi demo must select every eligible file");
  });
});

describe("summarizeDemoRun selected reasons", () => {
  it("requires selected files to record a recognized selection reason", () => {
    const reports = fullReports();
    const missingReason = withFiles(
      reports,
      reports.findingsDocument.files.map((file, index) =>
        index === 0 ? { ...file, piReason: "full-mode", piSelectionReason: undefined } : file,
      ),
    );
    expect(() =>
      summarizeDemoRun({ ...baseInput(reports), findingsDocument: missingReason.findingsDocument }),
    ).toThrow("selected Pi files must carry a valid selection reason");

    const unknownReason = withFiles(
      reports,
      reports.findingsDocument.files.map((file, index) =>
        index === 0 ? { ...file, piSelectionReason: "unknown" } : file,
      ),
    );
    expect(() =>
      summarizeDemoRun({ ...baseInput(reports), findingsDocument: unknownReason.findingsDocument }),
    ).toThrow("selected Pi files must carry a valid selection reason");
  });
});

describe("summarizeDemoRun token counts", () => {
  it("rejects invalid Pi token counts instead of showing zero", () => {
    const reports = fullReports();
    const invalidUsage = [
      { piCalls: 1, piTokens: { output: 5 } },
      { piCalls: 1, piTokens: { input: 10, output: "5" } },
      { piCalls: 1, piTokens: { input: -1, output: 5 } },
      { piCalls: 1, piTokens: { input: 1.5, output: 5 } },
      { piCalls: 1, piTokens: { input: 10, output: 5.5 } },
    ];

    invalidUsage.forEach((usage) => {
      const updated = withSummaryUsage(reports, usage);
      expect(() => summarizeDemoRun(baseInput(updated))).toThrow(
        "demo Pi token usage must include safe non-negative integer input and output counts",
      );
    });
  });
});

describe("summarizeDemoRun local mode", () => {
  it("allows explicit OSS-only reports without claiming Pi coverage", () => {
    const result = summarizeDemoRun({
      ...baseInput(localReports(0)),
      mode: "local",
      gitSha: "local-sha",
    });
    expect(result.piCoverage).toBeUndefined();
  });

  it("rejects an OSS-only report whose Pi coverage is not all zero", () => {
    expect(() =>
      summarizeDemoRun({
        ...baseInput(localReports(26)),
        mode: "local",
        gitSha: "local-sha",
      }),
    ).toThrow("OSS-only demo unexpectedly contains Pi coverage");
  });
});
