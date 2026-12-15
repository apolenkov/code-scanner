// Regression tests for viewer review fixes.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "../analysis-evidence/app.js";
import { EngineCoverage } from "../analysis-evidence/engine-coverage.js";
import { setScrollIntoView } from "../test-utils/stub-scroll.js";
import type { ReportData } from "./model.js";
import { SeverityBadge } from "./severity-badge.js";

const report: ReportData = {
  schemaVersion: 1,
  findings: [
    {
      id: "f1",
      kind: "credential-secret",
      severity: "high",
      confidence: "high",
      paths: ["src/a.ts"],
      span: { startLine: 3, endLine: 3 },
      excerpt: "ab…yz",
      detectors: ["oss"],
      detectorVersion: "t@1",
    },
  ],
  files: [
    { path: "src/a.ts", verdict: "flagged", findingIds: ["f1"] },
    { path: "img.png", verdict: "skipped", reason: "binary", findingIds: [] },
  ],
  summary: {
    target: "/work/my-repo",
    generatedAt: "2026-09-22T00:00:00Z",
    coverage: { oss: { checked: 1, skipped: 1, errors: 0 } },
  },
} as unknown as ReportData;

const setReport = (value: ReportData): void => {
  vi.stubGlobal("__SCAN_REPORT__", value);
};

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const testHeadingAndSkipLink = (): void => {
  setReport(report);
  render(<App />);
  expect(screen.getByRole("heading", { level: 1, name: "my-repo" })).toBeDefined();
  expect(screen.getByText(/1 of 2 files flagged/)).toBeDefined();
  expect(screen.getByRole("link", { name: "Skip to Results" })).toBeDefined();
};

const testRestoresTabAfterSkip = async (): Promise<void> => {
  setReport(report);
  render(<App />);
  const files = screen.getByRole("tab", { name: "Files" });
  expect(files.getAttribute("aria-selected")).toBe("false");
  fireEvent.click(files);
  expect(files.getAttribute("aria-selected")).toBe("true");
  expect(window.location.hash).toBe("#tab=files");
  const skip = screen.getByRole("link", { name: "Skip to Results" });
  skip.focus();
  fireEvent.click(skip);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(window.location.hash).toBe("#tab=files");
  expect(document.activeElement).toBe(screen.getByRole("main"));
  cleanup();
  render(<App />);
  expect(screen.getByRole("tab", { name: "Files" }).getAttribute("aria-selected")).toBe("true");
};

const testLongDirectoryRoundTrip = (): void => {
  const directory = "long-directory".repeat(12);
  const path = `${directory}/secret.ts`;
  setReport({
    ...report,
    findings: report.findings.map((finding) => ({
      ...finding,
      paths: [path],
    })),
    files: [{ path, verdict: "flagged", findingIds: ["f1"] }],
  });
  render(<App />);
  fireEvent.change(screen.getByRole("combobox", { name: "Directory" }), {
    target: { value: directory },
  });
  expect(screen.getByText("ab…yz")).toBeDefined();
  cleanup();
  render(<App />);
  const selected = screen.getByRole("combobox", { name: "Directory" });
  if (!(selected instanceof HTMLSelectElement)) throw new TypeError("expected a directory select");
  expect(selected.value).toBe(directory);
  expect(screen.getByText("ab…yz")).toBeDefined();
  expect(screen.getByRole("status").textContent).toContain("1 of 1");
};

const testKeepsFilterAfterSkip = async (): Promise<void> => {
  setReport(report);
  render(<App />);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), {
    target: { value: "ab…yz" },
  });
  const before = window.location.hash;
  fireEvent.click(screen.getByRole("link", { name: "Skip to Results" }));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(window.location.hash).toBe(before);
  cleanup();
  render(<App />);
  const search = screen.getByRole("searchbox", { name: "Search" });
  if (!(search instanceof HTMLInputElement)) throw new TypeError("expected a search input");
  expect(search.value).toBe("ab…yz");
  expect(screen.getByText("ab…yz")).toBeDefined();
};

const testClearFilters = (): void => {
  setReport(report);
  render(<App />);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), {
    target: { value: "zzz" },
  });
  expect(window.location.hash).toContain("q=zzz");
  expect(screen.getByRole("status").textContent).toContain("0 of 1");
  fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
  expect(screen.getByRole("status").textContent).toContain("1 of 1");
  expect(window.location.hash).not.toContain("q=");
};

const testCoverageCounts = (): void => {
  setReport(report);
  render(<App />);
  const list = screen.getByRole("list", { name: "Coverage by engine" });
  expect(within(list).getByText(/1 checked/)).toBeDefined();
  expect(within(list).getByText(/skipped 1 \(Skip reasons not recorded\)/)).toBeDefined();
  expect(list.textContent).not.toContain("binary 1");
  expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  expect(list.textContent).not.toContain("not selected");
  expect(screen.queryByText("Anonymization gateway")).toBeNull();
};

const testNoEngineList = (): void => {
  render(<EngineCoverage coverage={undefined} files={[]} />);
  expect(screen.queryByRole("list", { name: "Coverage by engine" })).toBeNull();
};

const testSelectedWithCoverage = (): void => {
  render(
    <EngineCoverage
      coverage={{ oss: { checked: 2, skipped: 0, errors: 0 } }}
      files={[]}
      selected={["oss", "agw"]}
    />,
  );
  const list = screen.getByRole("list", { name: "Coverage by engine" });
  expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  expect(within(list).getByText("no coverage recorded")).toBeDefined();
  expect(within(list).queryByText("Pi")).toBeNull();
};

const testCustomCoverageStream = (): void => {
  render(
    <EngineCoverage
      coverage={{
        oss: { checked: 2, skipped: 0, errors: 0 },
        "my-detector": { checked: 1, skipped: 0, errors: 0 },
      }}
      files={[]}
      selected={["oss"]}
    />,
  );
  const list = screen.getByRole("list", { name: "Coverage by engine" });
  expect(within(list).getAllByRole("listitem")).toHaveLength(2);
};

const testSelectedUncovered = (): void => {
  render(<EngineCoverage coverage={{}} files={[]} selected={["agw"]} />);
  expect(screen.getByText("no coverage recorded")).toBeDefined();
};

const testSeverityGlyph = (): void => {
  render(<SeverityBadge severity="high" />);
  expect(screen.getByText("high").textContent).toContain("▲");
};

const testHidesPiCoverage = (): void => {
  setReport({
    ...report,
    piCoverage: {
      mode: "full",
      eligible: 0,
      selected: 0,
      checked: 0,
      notSelected: 0,
      errors: 0,
      technicalSkipped: 0,
      calls: 0,
    },
  });
  render(<App />);
  expect(screen.queryByText(/Pi mode:/)).toBeNull();
  expect(screen.queryByLabelText(/Pi mode:/)).toBeNull();
};

const testNoEngineUnknown = (): void => {
  setReport(report);
  render(<App />);
  expect(screen.queryByText("Engine unknown")).toBeNull();
};

const testDrawerFocusAndClose = (): void => {
  setScrollIntoView(() => undefined);
  setReport(report);
  render(<App />);
  fireEvent.click(screen.getByRole("tab", { name: "Files" }));
  const row = screen.getByRole("button", { name: "src/a.ts" });
  row.focus();
  fireEvent.click(row);
  const drawer = screen.getByRole("complementary");
  expect(document.activeElement).toBe(drawer);
  fireEvent.keyDown(drawer, { key: "Escape" });
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(document.activeElement).toBe(row);
};

describe("viewer review fixes", () => {
  it("has an h1 with the repo name, a verdict headline and a skip link", testHeadingAndSkipLink);

  it(
    "restores the selected tab after skipping to results without overwriting the hash",
    testRestoresTabAfterSkip,
  );

  it("round-trips a selected directory longer than 128 characters", testLongDirectoryRoundTrip);

  it("keeps a selected finding filter when the skip link is activated", testKeepsFilterAfterSkip);

  it("offers Clear filters on an empty result and announces counts", testClearFilters);

  it(
    "shows checked and skipped without recorded reasons, and no row for engines the scan did not select",
    testCoverageCounts,
  );

  it("renders no engine list when the scan named no engines", testNoEngineList);
});

describe("viewer review fixes coverage", () => {
  it(
    "lists a selected engine next to the one with coverage, and skips the rest",
    testSelectedWithCoverage,
  );

  it(
    "lists a custom stream that has coverage even when the request omits it",
    testCustomCoverageStream,
  );

  it("marks selected but uncovered engines instead of not selected", testSelectedUncovered);

  it("encodes severity with a glyph as well as colour", testSeverityGlyph);

  it("hides the Pi coverage row when Pi did not run", testHidesPiCoverage);

  it("does not print Engine unknown when a finding has no engine", testNoEngineUnknown);

  it(
    "opens the Files drawer with focus and closes it on Escape back to the row",
    testDrawerFocusAndClose,
  );
});
