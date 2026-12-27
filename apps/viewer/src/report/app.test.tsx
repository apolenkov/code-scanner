// Tests for the portable viewer app shell, tabs and interactions.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReportData } from "../model/model.js";
import { App } from "./app.js";

const report: ReportData = {
  schemaVersion: 1,
  findings: [
    {
      id: "f1",
      paths: ["src/a.ts"],
      kind: "person-name",
      detectors: ["agw", "oss"],
      severity: "medium",
      span: { startLine: 3, endLine: 3 },
      excerpt: "Iv…ov [11]",
      confidence: "medium",
      detectorVersion: "t@1",
    },
    {
      id: "f2",
      paths: ["docs/b.md"],
      kind: "credential-secret",
      detectors: ["oss"],
      severity: "high",
      excerpt: "ab…yz [40]",
      confidence: "high",
      detectorVersion: "t@1",
    },
  ],
  files: [
    { path: "src/a.ts", verdict: "flagged", findingIds: ["f1"] },
    { path: "docs/b.md", verdict: "flagged", findingIds: ["f2"] },
    { path: "src/c.ts", verdict: "clean", findingIds: [] },
  ],
  summary: { target: "/repo", generatedAt: "2026-09-22T00:00:00Z" },
};

const legacyAssessment = {
  status: "scored" as const,
  ranges: [
    {
      id: "0:10",
      startOffset: 0,
      endOffset: 10,
      span: { startLine: 1, endLine: 1 },
      scores: { personal: 0.9, credentials: 0, corporate: 0, marker: 0 },
      inputTokens: 24,
      model: "multilingual",
      modelRevision: "laya@1",
      questionVersion: "questions@1",
    },
  ],
  textChars: 10,
  questionsVersion: "questions@1",
  model: "multilingual",
  modelRevision: "laya@1",
};

const legacyReport = {
  schemaVersion: 2,
  findings: [
    {
      id: "f1",
      paths: ["src/a.ts"],
      kind: "classifier-sensitive",
      detectors: ["laya"],
      severity: "medium",
      excerpt: "TO…78 [10]",
      confidence: "medium",
      detectorVersion: "laya@1",
    },
  ],
  files: [
    {
      path: "src/a.ts",
      verdict: "flagged",
      findingIds: ["f1"],
      sha256: "a".repeat(64),
      piStatus: "checked",
      piReason: "laya-threshold",
    },
  ],
  layaAssessments: [{ sha256: "a".repeat(64), paths: ["src/a.ts"], assessment: legacyAssessment }],
  piCoverage: {
    mode: "triage",
    threshold: 0.3,
    eligible: 1,
    selected: 1,
    checked: 1,
    notSelected: 0,
    errors: 0,
    technicalSkipped: 0,
    calls: 1,
  },
  summary: { target: "/repo", generatedAt: "2026-09-22T00:00:00Z" },
} as unknown as ReportData;

const customStreamNames = ["__proto__", "constructor", "toString"];

const countCases = [
  {
    count: 0,
    headline: "No files flagged",
    findingLabel: "0 findings",
    statusLabel: "0 of 0 findings shown",
  },
  {
    count: 1,
    headline: "1 of 1 file flagged",
    findingLabel: "1 finding",
    statusLabel: "1 of 1 finding shown",
  },
  {
    count: 2,
    headline: "2 of 2 files flagged",
    findingLabel: "2 findings",
    statusLabel: "2 of 2 findings shown",
  },
];

const setReport = (value: ReportData): void => {
  vi.stubGlobal("__SCAN_REPORT__", value);
};

const clearScanReport = (): void => {
  vi.unstubAllGlobals();
};

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const testCustomStream = (stream: string): void => {
  setReport({
    ...report,
    findings: report.findings.map((finding) => ({
      ...finding,
      detectors: [stream],
    })),
  });
  render(<App />);
  expect(
    within(screen.getByRole("combobox", { name: "Source" })).getByRole("option", {
      name: stream,
    }),
  ).toBeDefined();
  expect(screen.getByText("Iv…ov [11]")).toBeDefined();
  const details = screen.getAllByText("Details", {
    selector: "summary",
  })[0];
  if (details === undefined) throw new Error("expected finding details");
  const panel = details.closest("details");
  if (panel === null) throw new Error("expected a details panel");
  fireEvent.click(details);
  expect(within(panel).getByText(`Custom stream (${stream})`)).toBeDefined();
};

const testLegacyReport = (): void => {
  setReport(legacyReport);
  render(<App />);
  expect(screen.getByText("TO…78 [10]")).toBeDefined();
  expect(screen.getByText("Pi mode: triage")).toBeDefined();
  expect(screen.queryByLabelText("Laya pin status")).toBeNull();
};

const testHeaderAndFindings = (): void => {
  setReport(report);
  render(<App />);
  expect(screen.getByText("code-scanner report")).toBeDefined();
  expect(screen.getByText("/repo", { exact: false })).toBeDefined();
  expect(screen.getByText("Iv…ov [11]")).toBeDefined();
  expect(screen.getByText("ab…yz [40]")).toBeDefined();
  expect(within(screen.getByRole("table")).getAllByText("Anonymization gateway")).toHaveLength(2);
  expect(within(screen.getByRole("table")).getAllByText("OSS")).toHaveLength(4);
  expect(screen.getByText("Files Processed")).toBeDefined();
  expect(screen.getByText("Incomplete Checks")).toBeDefined();
  expect(
    within(screen.getByRole("combobox", { name: "Kind" })).getByRole("option", {
      name: "Person name",
    }),
  ).toBeDefined();
};

const testSwitchesToFiles = (): void => {
  setReport(report);
  render(<App />);
  fireEvent.click(screen.getByRole("tab", { name: "Files" }));
  expect(screen.getAllByText("flagged", { selector: "span" })).toHaveLength(2);
  expect(screen.getByText("clean", { selector: "span" })).toBeDefined();
  expect(screen.getByText("src/c.ts")).toBeDefined();
};

const testLongTargetWrap = (): void => {
  const name = "synthetic-repository".repeat(12);
  const target = `/synthetic/${"nested-directory/".repeat(12)}${name}`;
  setReport({
    ...report,
    summary: { ...report.summary, target },
  });
  render(<App />);

  const header = screen.getByRole("banner");
  expect(within(header).getByRole("heading", { level: 1 }).textContent).toBe(name);
  expect(within(header).getByText(target).textContent).toBe(target);
  expect(header.classList.contains("wrap-anywhere")).toBe(true);

  fireEvent.click(screen.getByRole("tab", { name: "Files" }));
  expect(screen.getByRole("tab", { name: "Files" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByText("src/c.ts")).toBeDefined();
};

const testSortUngroupedByFile = (): void => {
  const reportFindings = report.findings.map((finding) =>
    finding.id === "f1"
      ? { ...finding, paths: ["z/payroll.ts"], severity: "high" as const }
      : { ...finding, paths: ["a/secret.txt"], severity: "low" as const },
  );
  setReport({ ...report, findings: reportFindings });
  render(<App />);
  fireEvent.change(screen.getByRole("combobox", { name: "Group" }), {
    target: { value: "none" },
  });
  const table = screen.getByRole("table");
  expect(within(table).getAllByRole("row")[1]?.textContent).toContain("z/payroll.ts");
  fireEvent.change(screen.getByRole("combobox", { name: "Sort Findings By" }), {
    target: { value: "file" },
  });
  expect(within(table).getAllByRole("row")[1]?.textContent).toContain("a/secret.txt");
};

const testGroupsByKind = (): void => {
  setReport(report);
  render(<App />);
  expect(screen.getByText(/Credential or secret · 1/)).toBeDefined();
  expect(screen.getByText(/Person name · 1/)).toBeDefined();
};

const testEmptyReport = (): void => {
  clearScanReport();
  render(<App />);
  expect(screen.getByText(/no findings match the filter/i)).toBeDefined();
};

const testTitleCaseTarget = (): void => {
  setReport({
    ...report,
    summary: { ...report.summary, target: "" },
  });
  render(<App />);
  expect(screen.getByRole("heading", { name: "Scan Report", level: 1 })).toBeDefined();
};

const testGroupsByFileCleanVisible = (): void => {
  setReport(report);
  render(<App />);
  fireEvent.change(screen.getByRole("combobox", { name: "Group" }), {
    target: { value: "file" },
  });
  expect(screen.getByText("src/c.ts")).toBeDefined();
  expect(screen.getByText("clean", { selector: "span" })).toBeDefined();
};

const testFiltersByVerdictAndQuery = (): void => {
  setReport(report);
  render(<App />);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), {
    target: { value: "ab…yz" },
  });
  expect(screen.queryByText("Iv…ov [11]")).toBeNull();
  expect(screen.getByText("ab…yz [40]")).toBeDefined();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), {
    target: { value: "" },
  });
  expect(screen.getByText("Iv…ov [11]")).toBeDefined();
  fireEvent.change(screen.getByRole("combobox", { name: "Verdict" }), {
    target: { value: "clean" },
  });
  expect(screen.getByText(/no findings match the filter/i)).toBeDefined();
};

const testRevealLabel = (): void => {
  setReport({
    ...report,
    summary: { ...report.summary, reveal: true },
  });
  render(<App />);
  expect(
    screen.getByRole("columnheader", {
      name: "Unmasked Excerpt (--reveal)",
    }),
  ).toBeDefined();
};

const testRevealFileDrawer = (): void => {
  setReport({
    ...report,
    findings: report.findings.map((finding) => ({
      ...finding,
      excerpt: "complete matched value",
    })),
    summary: { ...report.summary, reveal: true, excerptMode: "revealed" },
  });
  render(<App />);
  fireEvent.click(screen.getByRole("tab", { name: "Files" }));
  fireEvent.click(screen.getByRole("button", { name: "src/a.ts" }));

  const drawer = screen.getByRole("region", {
    name: "file findings table",
  });
  expect(
    within(drawer).getByRole("columnheader", {
      name: "Unmasked Excerpt (--reveal)",
    }),
  ).toBeDefined();
  expect(within(drawer).getByText("complete matched value")).toBeDefined();
  fireEvent.click(within(drawer).getByText("Details", { selector: "summary" }));
  expect(within(drawer).getByText(/This report used --reveal/)).toBeDefined();
};

const checkNotStoredMain = (): void => {
  expect(
    screen.getByRole("columnheader", {
      name: "Excerpt Not Stored (--reveal)",
    }),
  ).toBeDefined();
  expect(screen.getAllByText("Not stored")).toHaveLength(2);
  const mainDetails = screen.getAllByText("Details", { selector: "summary" }).at(0);
  if (mainDetails === undefined) {
    throw new Error("expected finding details in the main table");
  }
  fireEvent.click(mainDetails);
  const mainDetailsPanel = mainDetails.closest("details");
  if (mainDetailsPanel === null) {
    throw new Error("expected main table details panel");
  }
  expect(
    within(mainDetailsPanel).getByText(/does not store excerpts in local history/),
  ).toBeDefined();
};

const checkNotStoredDrawer = (): void => {
  fireEvent.click(screen.getByRole("tab", { name: "Files" }));
  fireEvent.click(screen.getByRole("button", { name: "src/a.ts" }));
  const drawer = screen.getByRole("region", {
    name: "file findings table",
  });
  expect(
    within(drawer).getByRole("columnheader", {
      name: "Excerpt Not Stored (--reveal)",
    }),
  ).toBeDefined();
  expect(within(drawer).getByText("Not stored")).toBeDefined();
  fireEvent.click(within(drawer).getByText("Details", { selector: "summary" }));
  const drawerDetailsPanel = within(drawer)
    .getByText("Details", { selector: "summary" })
    .closest("details");
  if (drawerDetailsPanel === null) {
    throw new Error("expected file drawer details panel");
  }
  expect(
    within(drawerDetailsPanel).getByText(/does not store excerpts in local history/),
  ).toBeDefined();
};

const testNotStoredReveal = (): void => {
  setReport({
    ...report,
    findings: report.findings.map((finding) => ({
      ...finding,
      excerpt: "…",
    })),
    summary: { ...report.summary, reveal: true, excerptMode: "not-stored" },
  });
  render(<App />);
  checkNotStoredMain();
  checkNotStoredDrawer();
};

const testEmptiedFileGroupPathSearch = (): void => {
  setReport(report);
  render(<App />);
  fireEvent.change(screen.getByRole("combobox", { name: "Group" }), {
    target: { value: "file" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Kind" }), {
    target: { value: "person-name" },
  });
  expect(screen.queryByText("docs/b.md")).toBeNull();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), {
    target: { value: "b.md" },
  });
  expect(screen.getByText("docs/b.md")).toBeDefined();
  expect(screen.queryByText("ab…yz [40]")).toBeNull();
};

const testCountLabels = ({
  count,
  headline,
  findingLabel,
  statusLabel,
}: (typeof countCases)[number]): void => {
  setReport({
    ...report,
    findings: report.findings.slice(0, count),
    files: report.files.slice(0, count),
  });
  render(<App />);
  expect(
    within(screen.getByRole("banner")).getByText(`${headline} · ${findingLabel}`, {
      exact: false,
    }),
  ).toBeDefined();
  expect(screen.getByRole("status").textContent).toBe(statusLabel);
};

const testSingularTotalAfterFilter = (): void => {
  setReport({
    ...report,
    findings: report.findings.slice(0, 1),
    files: report.files.slice(0, 1),
  });
  render(<App />);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), {
    target: { value: "no-matching-synthetic-finding" },
  });
  expect(screen.getByRole("status").textContent).toBe("0 of 1 finding shown");
  expect(screen.queryByText("Iv…ov [11]")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
  expect(screen.getByRole("status").textContent).toBe("1 of 1 finding shown");
  expect(screen.getByText("Iv…ov [11]")).toBeDefined();
};

const testFileOnlyDirectories = (): void => {
  setReport({
    schemaVersion: 1,
    findings: [],
    files: [{ path: "vendor/empty.ts", verdict: "clean", findingIds: [] }],
  });
  render(<App />);
  fireEvent.change(screen.getByRole("combobox", { name: "Group" }), {
    target: { value: "file" },
  });
  const select = screen.getByRole("combobox", { name: "Directory" });
  const options = [...select.querySelectorAll("option")].map((option) =>
    option.getAttribute("value"),
  );
  expect(options).toContain("vendor");
};

describe("App", () => {
  it.each(customStreamNames)(
    "renders a custom stream named %s in filters, rows and details",
    testCustomStream,
  );
  it(
    "opens a legacy v2 report with triage coverage and classifier findings, without Laya surfaces",
    testLegacyReport,
  );

  it("renders the header, findings tab and both findings", testHeaderAndFindings);

  it("switches to the files tab and shows verdicts", testSwitchesToFiles);

  it(
    "allows long target words to wrap while preserving the complete name and path",
    testLongTargetWrap,
  );

  it("lets the user sort ungrouped findings by file path", testSortUngroupedByFile);

  it("groups findings by kind with headers", testGroupsByKind);
});

describe("App display", () => {
  it("renders an empty report without crashing", testEmptyReport);

  it("uses a Title Case report heading when the target is empty", testTitleCaseTarget);

  it("groups by file and keeps clean files visible", testGroupsByFileCleanVisible);

  it("filters findings by verdict and search query", testFiltersByVerdictAndQuery);

  it("labels revealed excerpts so they are not mistaken for masked values", testRevealLabel);

  it("uses reveal mode in the file drawer", testRevealFileDrawer);

  it("marks exported reveal excerpts as not stored in tables and details", testNotStoredReveal);

  it(
    "keeps a file group emptied by a kind filter only when search hits its path",
    testEmptiedFileGroupPathSearch,
  );
});

describe("App counts", () => {
  it.each(countCases)(
    "uses grammatical count labels for $count findings and files",
    testCountLabels,
  );

  it("keeps the singular total when a filter hides the only finding", testSingularTotalAfterFilter);

  it(
    "offers file-only directories in the directory select when grouped by file",
    testFileOnlyDirectories,
  );
});

const clean = { path: "ok.ts", verdict: "clean", findingIds: [] } as const;
const failed = { path: "failed.ts", verdict: "error", code: "agw-auth", findingIds: [] } as const;
const skipped = {
  path: "missing.ts",
  verdict: "skipped",
  reason: "missing",
  findingIds: [],
} as const;

describe("report coverage in the banner", () => {
  it.each([
    { files: [failed], label: "No files checked" },
    { files: [skipped], label: "No files fully checked" },
    { files: [], label: "No files checked" },
    { files: [clean, failed, skipped], label: "1 of 3 files fully checked" },
  ])("warns when coverage is incomplete: $label", ({ files, label }) => {
    setReport({ ...report, findings: [], files });
    render(<App />);
    const banner = screen.getByRole("banner").textContent;
    expect(banner).not.toContain("✓");
    expect(banner).toContain(label);
  });
});

describe("report coverage alongside verdicts", () => {
  it("warns when a stream failed despite a clean file verdict", () => {
    setReport({
      ...report,
      findings: [],
      files: [clean],
      summary: {
        coverage: { oss: { checked: 0, errors: 1, skipped: 0 } },
      },
    });
    render(<App />);
    const banner = screen.getByRole("banner").textContent;
    expect(banner).not.toContain("✓");
    expect(banner).toContain("Incomplete coverage");
  });

  it("shows a check mark for checked clean files", () => {
    setReport({ ...report, findings: [], files: [clean] });
    render(<App />);
    expect(screen.getByRole("banner").textContent).toContain("✓ No files flagged");
  });
});

it("keeps findings visible when a second file failed", () => {
  setReport({
    ...report,
    findings: report.findings.slice(0, 1),
    files: [...report.files.slice(0, 1), failed],
  });
  render(<App />);
  const banner = screen.getByRole("banner").textContent;
  expect(banner).toContain("1 of 2 files flagged");
  expect(banner).toContain("1 of 2 files fully checked");
});

it("keeps a pending tool visible even when every file is clean", () => {
  setReport({
    ...report,
    findings: [],
    files: [clean],
    summary: {
      outcome: {
        kind: "skipped",
        glyph: "⊘",
        label: "Skipped",
        headline: "⊘ Completed — gitleaks skipped",
      },
    },
  });
  render(<App />);
  const banner = screen.getByRole("banner").textContent;
  expect(banner).toContain("gitleaks skipped");
  expect(banner).not.toContain("✓");
});

it("does not count a finding as full coverage while a stream waits", () => {
  setReport({
    ...report,
    files: [...report.files.slice(0, 1), skipped],
    summary: {
      outcome: {
        kind: "skipped",
        glyph: "⊘",
        label: "Skipped",
        headline: "⊘ Completed — agw skipped",
        waiting: true,
      },
    },
  });
  render(<App />);
  const banner = screen.getByRole("banner").textContent;
  expect(banner).toContain("1 of 2 files flagged");
  expect(banner).toContain("Incomplete coverage");
  expect(banner).not.toContain("1 of 2 files fully checked");
});

it("reuses the banner service row with a compact narrow build label", () => {
  vi.stubEnv("VITE_BUILD_LABEL", "Build abc1234 · 2026-12-27 12:34 UTC dirty");
  try {
    render(<App />);
    const label = within(screen.getByRole("banner")).getByText(
      "Build abc1234 · 2026-12-27 12:34 UTC dirty",
    );
    const service = label.closest("p");
    expect(service?.classList.contains("truncate")).toBe(true);
    expect(service?.title).toContain("Build abc1234 · 2026-12-27 12:34 UTC dirty");
    expect(service?.textContent).toContain("code-scanner report");
    const compact = within(screen.getByRole("banner")).getByText("Build abc1234 dirty");
    expect(compact.closest("p")).toBe(service);
    expect(compact.classList.contains("lg:hidden")).toBe(true);
    expect(label.classList.contains("max-lg:sr-only")).toBe(true);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("shows an explicit unknown build when metadata is missing", () => {
  vi.stubEnv("VITE_BUILD_LABEL", undefined);
  try {
    render(<App />);
    expect(within(screen.getByRole("banner")).getByTitle("Build unknown")).toBeDefined();
  } finally {
    vi.unstubAllEnvs();
  }
});
