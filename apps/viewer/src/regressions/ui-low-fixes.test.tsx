// Regression tests for low-priority viewer UI fixes.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FilesPane } from "../files/files-pane.js";
import { FindingsPane } from "../findings/panes.js";
import type { ReportData, ViewerFile } from "../model/model.js";
import { App } from "../report/app.js";
import { EngineCoverage } from "../report/engine-coverage.js";

const report: ReportData = {
  schemaVersion: 1,
  findings: [
    {
      id: "f1",
      kind: "credential-secret",
      severity: "high",
      confidence: "high",
      paths: ["src/a.ts"],
      excerpt: "masked",
      detectors: ["oss"],
      detectorVersion: "test@1",
    },
  ],
  files: [
    { path: "src/a.ts", verdict: "flagged", findingIds: ["f1"] },
    { path: "src/b.ts", verdict: "clean", findingIds: [] },
  ],
};

const closeWays = ["Close", "Escape"] as const;
const pureSkipReasons = ["missing", "symlink", "submodule", "untracked"] as const;
const globalSkipReasons = ["size", "binary", "encoding"] as const;
const arbitraryReasons = ["detector-skip", "pi-not-selected"] as const;
const ossCheckedVerdicts = ["clean", "flagged"] as const;

const verifiedPiSkipFiles: ViewerFile[] = [
  {
    path: "src/a.ts",
    verdict: "clean",
    findingIds: [],
    piStatus: "technical-skip",
    piReason: "detector-skip",
  },
  {
    path: "src/b.ts",
    verdict: "clean",
    findingIds: [],
    piStatus: "not-selected",
    piReason: "pi-not-selected",
  },
];

const setReport = (value: ReportData): void => {
  vi.stubGlobal("__SCAN_REPORT__", value);
};

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const testWrapsSummaryPath = (): void => {
  const target = `/repo/${"long-directory/".repeat(20)}project`;
  const generatedAt = "2026-09-29T12:34:00Z";
  setReport({
    ...report,
    summary: { target, generatedAt },
  });
  render(<App />);
  const header = screen.getByRole("banner");
  const time = header.querySelector("time");
  expect(time?.getAttribute("datetime")).toBe(generatedAt);
  expect(time?.closest(".break-all")).toBeNull();
  expect(within(header).getByText(target).classList.contains("break-all")).toBe(true);
};

const testDirectoryLabels = (Pane: typeof FilesPane): void => {
  const literal = "caf\\xE9";
  const paths = [".git/[bytes:636166e92f61]", `${literal}/b`];
  const files = paths.map((path) => ({ path, verdict: "clean" as const, findingIds: [] }));
  const findings = report.findings.map((finding) => ({ ...finding, paths }));
  render(<Pane report={{ ...report, files, findings }} />);
  const select = within(screen.getByRole("combobox", { name: "Directory" }));
  const encoded = select.getByRole("option", { name: `${literal} (invalid UTF-8)` });
  expect(encoded.getAttribute("value")).toBe(".git/[bytes:636166e9]");
  expect(select.getByRole("option", { name: literal }).getAttribute("value")).toBe(literal);
};

const testTitleCaseControls = (): void => {
  render(<FindingsPane report={report} />);
  expect(screen.getByRole("searchbox", { name: "Search" })).toBeDefined();
  expect(screen.getByRole("combobox", { name: "Sort Findings By" })).toBeDefined();
  expect(screen.getByRole("combobox", { name: "Group" })).toBeDefined();
  ["Finding", "Location", "Masked Excerpt", "Source", "ID"].forEach((name) => {
    expect(screen.getByRole("columnheader", { name })).toBeDefined();
  });
};

const testReturnsFocusAfterClose = (close: (typeof closeWays)[number]): void => {
  render(<FilesPane report={report} />);
  const opener = screen.getByRole("button", { name: "src/a.ts" });
  screen.getByRole("checkbox").focus();
  fireEvent.click(opener);
  const drawer = screen.getByRole("complementary");
  if (close === "Close") fireEvent.click(within(drawer).getByRole("button", { name: /close/i }));
  else fireEvent.keyDown(drawer, { key: "Escape" });
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(document.activeElement).toBe(opener);
};

const testReturnsFocusToRecentFile = (close: (typeof closeWays)[number]): void => {
  render(<FilesPane report={report} />);
  fireEvent.click(screen.getByRole("button", { name: "src/a.ts" }));
  const opener = screen.getByRole("button", { name: "src/b.ts" });
  fireEvent.click(opener);
  const drawer = screen.getByRole("complementary");
  if (close === "Close") fireEvent.click(within(drawer).getByRole("button", { name: /close/i }));
  else fireEvent.keyDown(drawer, { key: "Escape" });
  expect(document.activeElement).toBe(opener);
};

const testAttributesPureSkip = (reason: (typeof pureSkipReasons)[number]): void => {
  render(
    <EngineCoverage
      coverage={{
        oss: { checked: 0, skipped: 1, errors: 0 },
        pi: { checked: 0, skipped: 1, errors: 0 },
      }}
      files={[
        {
          path: "excluded.dat",
          verdict: "skipped",
          reason,
          findingIds: [],
          piStatus: "technical-skip",
          piReason: "file-excluded",
        },
      ]}
    />,
  );
  const list = screen.getByRole("list", { name: "Coverage by engine" });
  expect(within(list).getAllByText(`skipped 1 (${reason} 1)`)).toHaveLength(2);
  expect(list.textContent).not.toContain("excluded from Pi review");
};

const testGlobalSkipReason = (reason: (typeof globalSkipReasons)[number]): void => {
  render(
    <EngineCoverage
      coverage={{ oss: { checked: 1, skipped: 1, errors: 0 } }}
      files={[
        {
          path: "checked.dat",
          verdict: "skipped",
          reason,
          findingIds: [],
        },
        {
          path: "src/skipped.ts",
          verdict: "skipped",
          reason: "detector-skip",
          findingIds: [],
        },
      ]}
    />,
  );
  const oss = screen.getByText("OSS", { selector: "abbr" }).closest("li");
  expect(oss?.textContent).toContain("1 checked");
  expect(oss?.textContent).toContain("skipped 1 (Skip reasons not recorded)");
  expect(oss?.textContent).not.toContain(`${reason} 1`);
};

const testPiExclusionBinary = (): void => {
  // spec scan-orchestration-pi: a read-phase exclusion is a Pi technical
  // skip with the safe reason file-excluded, never "not selected".
  render(
    <EngineCoverage
      coverage={{ pi: { checked: 1, skipped: 1, errors: 0 } }}
      files={[
        {
          path: "src/a.ts",
          verdict: "clean",
          findingIds: [],
          piStatus: "checked",
          piReason: "full-mode",
        },
        {
          path: "blob.bin",
          verdict: "skipped",
          reason: "binary",
          findingIds: [],
          piStatus: "technical-skip",
          piReason: "file-excluded",
        },
      ]}
    />,
  );
  const pi = screen.getByText("Pi", { selector: "abbr" }).closest("li");
  expect(pi?.textContent).toContain("skipped 1 (The file was excluded from Pi review 1)");
  expect(pi?.textContent).not.toContain("Skip reasons not recorded");
};

const testHidesExcessReasons = (): void => {
  render(
    <EngineCoverage
      coverage={{ oss: { checked: 0, skipped: 1, errors: 0 } }}
      files={[
        {
          path: "missing-a.ts",
          verdict: "skipped",
          reason: "missing",
          findingIds: [],
        },
        {
          path: "missing-b.ts",
          verdict: "skipped",
          reason: "missing",
          findingIds: [],
        },
      ]}
    />,
  );
  const oss = screen.getByText("OSS", { selector: "abbr" }).closest("li");
  expect(oss?.textContent).toContain("skipped 1 (Skip reasons not recorded)");
  expect(oss?.textContent).not.toContain("missing 2");
};

const testDoesNotAttributeArbitraryReason = (reason: (typeof arbitraryReasons)[number]): void => {
  render(
    <EngineCoverage
      coverage={{ oss: { checked: 0, skipped: 1, errors: 0 } }}
      files={[
        {
          path: "src/a.ts",
          verdict: "skipped",
          reason,
          findingIds: [],
        },
      ]}
    />,
  );
  const list = screen.getByRole("list", { name: "Coverage by engine" });
  expect(list.textContent).not.toContain(reason);
  expect(within(list).getByText(/skipped 1 \(Skip reasons not recorded\)/)).toBeDefined();
};

const testPiDetectorSkip = (verdict: (typeof ossCheckedVerdicts)[number]): void => {
  render(
    <EngineCoverage
      coverage={{
        pi: { checked: 0, skipped: 1, errors: 0 },
        oss: { checked: 1, skipped: 0, errors: 0 },
      }}
      files={[
        {
          path: "src/a.ts",
          verdict,
          findingIds: verdict === "flagged" ? ["f1"] : [],
          piStatus: "technical-skip",
          piReason: "detector-skip",
        },
      ]}
    />,
  );
  const list = screen.getByRole("list", { name: "Coverage by engine" });
  const pi = screen.getByText("Pi", { selector: "abbr" }).closest("li");
  const oss = screen.getByText("OSS", { selector: "abbr" }).closest("li");
  expect(pi?.textContent).toContain("Pi detector skipped the file 1");
  expect(list.textContent).not.toContain("first-stage");
  expect(oss?.textContent).not.toContain("Pi detector skipped the file");
  expect(oss?.textContent).toContain("skipped 0");
  expect(oss?.textContent).not.toContain("Skip reasons not recorded");
};

const testUntrustedPiReason = (): void => {
  const file = {
    path: "src/a.ts",
    verdict: "clean",
    findingIds: [],
    piStatus: "technical-skip",
    piReason: "token=synthetic-secret",
  } as unknown as ViewerFile;
  render(
    <EngineCoverage coverage={{ pi: { checked: 0, skipped: 1, errors: 0 } }} files={[file]} />,
  );
  const pi = screen.getByText("Pi", { selector: "abbr" }).closest("li");
  expect(pi?.textContent).toContain("skipped 1 (Skip reasons not recorded)");
  expect(pi?.textContent).not.toContain("token=synthetic-secret");
};

const testVerifiedPiReasons = (): void => {
  render(
    <EngineCoverage
      coverage={{
        pi: { checked: 0, skipped: 2, errors: 0 },
        oss: { checked: 1, skipped: 1, errors: 0 },
      }}
      files={verifiedPiSkipFiles}
    />,
  );
  const pi = screen.getByText("Pi", { selector: "abbr" }).closest("li");
  const oss = screen.getByText("OSS", { selector: "abbr" }).closest("li");
  expect(pi?.textContent).toContain("Pi detector skipped the file 1");
  expect(pi?.textContent).toContain("Skip reasons not recorded");
  expect(pi?.textContent).not.toContain("pi-not-selected");
  expect(oss?.textContent).not.toContain("Pi detector skipped the file");
  expect(oss?.textContent).toContain("Skip reasons not recorded");
};

const testShownCountVisible = (): void => {
  render(<FindingsPane report={report} />);
  const status = screen.getByText("1 of 1 finding shown");
  expect(status.getAttribute("role")).toBe("status");
  expect(status.classList.contains("sr-only")).toBe(false);
};

const testDoesNotTickZeroChecks = (): void => {
  render(
    <EngineCoverage
      coverage={{
        laya: { checked: 0, skipped: 2, errors: 0 },
        oss: { checked: 3, skipped: 0, errors: 0 },
      }}
      files={[]}
      selected={["laya", "oss"]}
    />,
  );
  const items = screen.getAllByRole("listitem");
  const ticks = (name: string) =>
    items.find((item) => item.textContent.includes(name))?.textContent;
  expect(ticks("0 checked")).not.toContain("✓");
  expect(ticks("3 checked")).toContain("✓");
};

describe("UI low-priority regressions", () => {
  it("wraps the summary path without breaking timestamp digits", testWrapsSummaryPath);

  it("labels directory options in files", () => {
    testDirectoryLabels(FilesPane);
  });
  it("labels directory options in findings", () => {
    testDirectoryLabels(FindingsPane);
  });
  it("uses Title Case for viewer controls and table headers", testTitleCaseControls);

  it.each(closeWays)(
    "returns focus to the clicked file after %s without automatic click focus",
    testReturnsFocusAfterClose,
  );

  it.each(closeWays)(
    "returns focus to the most recent file when switching drawers then using %s",
    testReturnsFocusToRecentFile,
  );

  it.each(pureSkipReasons)(
    "attributes a pure %s skip before detection to every stream",
    testAttributesPureSkip,
  );

  it.each(globalSkipReasons)(
    "does not attribute a global %s reason to the separate OSS skip",
    testGlobalSkipReason,
  );

  it("names the Pi exclusion of a binary file as its Pi skip reason", testPiExclusionBinary);

  it("hides recorded reasons when their count exceeds skipped coverage", testHidesExcessReasons);
});

describe("UI low-priority regressions coverage", () => {
  it.each(arbitraryReasons)(
    "does not attribute a %s reason to arbitrary streams",
    testDoesNotAttributeArbitraryReason,
  );

  it.each(ossCheckedVerdicts)(
    "attributes a Pi detector skip to Pi for a %s file checked by OSS",
    testPiDetectorSkip,
  );

  it("does not expose an untrusted Pi technical-skip reason", testUntrustedPiReason);

  it(
    "shows verified Pi technical-skip reasons only on Pi and marks partial missing reasons",
    testVerifiedPiReasons,
  );
});

const applyFileFilters = (directory: string, verdict: string): void => {
  fireEvent.change(screen.getByRole("combobox", { name: "Directory" }), {
    target: { value: directory },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Verdict" }), {
    target: { value: verdict },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "Flagged Only" }));
};

const expectRestoredFilterHash = (): void => {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  expect(hash.get("directory")).toBe("other");
  expect(hash.get("fileDirectory")).toBe("src");
  expect(hash.get("fileVerdict")).toBe("flagged");
  expect(hash.get("fileFlagged")).toBe("true");
};

const testRestoredFileFilters = (): void => {
  setReport({
    ...report,
    files: [...report.files, { path: "docs/c.ts", verdict: "flagged", findingIds: [] }],
  });
  window.history.replaceState(null, "", "/#tab=files&directory=other");
  const view = render(<App />);
  applyFileFilters("src", "flagged");
  expect(screen.getByRole("button", { name: "src/a.ts" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "src/b.ts" })).toBeNull();
  expect(screen.queryByRole("button", { name: "docs/c.ts" })).toBeNull();
  view.unmount();
  render(<App />);
  expect(screen.getByRole("combobox", { name: "Directory" })).toHaveProperty("value", "src");
  expect(screen.getByRole("combobox", { name: "Verdict" })).toHaveProperty("value", "flagged");
  expect(screen.getByRole("checkbox", { name: "Flagged Only" })).toHaveProperty("checked", true);
  expect(screen.queryByRole("button", { name: "src/b.ts" })).toBeNull();
  expect(screen.queryByRole("button", { name: "docs/c.ts" })).toBeNull();
  expectRestoredFilterHash();
  applyFileFilters("", "");
  expect(screen.getByRole("button", { name: "docs/c.ts" })).toBeDefined();
  expect(screen.getByRole("button", { name: "src/b.ts" })).toBeDefined();
  expect(new URLSearchParams(window.location.hash.slice(1)).get("directory")).toBe("other");
  expect(window.location.hash).not.toContain("fileDirectory");
  expect(window.location.hash).not.toContain("fileVerdict");
  expect(window.location.hash).not.toContain("fileFlagged");
};

describe("UI minor-review regressions", () => {
  it("shows the shown-findings count as visible text in the report", testShownCountVisible);

  it("does not tick an engine that checked nothing", testDoesNotTickZeroChecks);

  it("restores and clears Files filters across a report reload", testRestoredFileFilters);
});
