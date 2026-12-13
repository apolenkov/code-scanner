import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { App } from "./app.js";
import { EngineCoverage } from "./engine-coverage.js";
import { FilesPane } from "./files-pane.js";
import type { ReportData, ViewerFile } from "./model.js";
import { FindingsPane } from "./panes.js";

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

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("UI low-priority regressions", () => {
  it("wraps the summary path without breaking timestamp digits", () => {
    const target = `/repo/${"long-directory/".repeat(20)}project`;
    const generatedAt = "2026-09-29T12:34:00Z";
    window.__SCAN_REPORT__ = {
      ...report,
      summary: { target, generatedAt },
    };
    render(<App />);
    const header = screen.getByRole("banner");
    const time = header.querySelector("time");
    expect(time?.getAttribute("datetime")).toBe(generatedAt);
    expect(time?.closest(".break-all")).toBeNull();
    expect(
      within(header).getByText(target).classList.contains("break-all"),
    ).toBe(true);
  });

  it("uses Title Case for viewer controls and table headers", () => {
    render(<FindingsPane report={report} />);
    expect(screen.getByRole("searchbox", { name: "Search" })).toBeDefined();
    expect(
      screen.getByRole("combobox", { name: "Sort Findings By" }),
    ).toBeDefined();
    expect(screen.getByRole("combobox", { name: "Group" })).toBeDefined();
    for (const name of [
      "Finding",
      "Location",
      "Masked Excerpt",
      "Source",
      "ID",
    ]) {
      expect(screen.getByRole("columnheader", { name })).toBeDefined();
    }
  });

  it.each(["Close", "Escape"])(
    "returns focus to the clicked file after %s without automatic click focus",
    (close) => {
      render(<FilesPane report={report} />);
      const opener = screen.getByRole("button", { name: "src/a.ts" });
      screen.getByRole("checkbox").focus();
      fireEvent.click(opener);
      const drawer = screen.getByRole("complementary");
      if (close === "Close")
        fireEvent.click(within(drawer).getByRole("button", { name: /close/i }));
      else fireEvent.keyDown(drawer, { key: "Escape" });
      expect(screen.queryByRole("complementary")).toBeNull();
      expect(document.activeElement).toBe(opener);
    },
  );

  it.each(["Close", "Escape"])(
    "returns focus to the most recent file when switching drawers then using %s",
    (close) => {
      render(<FilesPane report={report} />);
      fireEvent.click(screen.getByRole("button", { name: "src/a.ts" }));
      const opener = screen.getByRole("button", { name: "src/b.ts" });
      fireEvent.click(opener);
      const drawer = screen.getByRole("complementary");
      if (close === "Close")
        fireEvent.click(within(drawer).getByRole("button", { name: /close/i }));
      else fireEvent.keyDown(drawer, { key: "Escape" });
      expect(document.activeElement).toBe(opener);
    },
  );

  it.each(["missing", "symlink", "submodule", "untracked"] as const)(
    "attributes a pure %s skip before detection to every stream",
    (reason) => {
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
      expect(within(list).getAllByText(`skipped 1 (${reason} 1)`)).toHaveLength(
        2,
      );
      expect(list.textContent).not.toContain("excluded from Pi review");
    },
  );

  it.each(["size", "binary", "encoding"] as const)(
    "does not attribute a global %s reason to the separate OSS skip",
    (reason) => {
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
      expect(oss?.textContent).toContain(
        "skipped 1 (Skip reasons not recorded)",
      );
      expect(oss?.textContent).not.toContain(`${reason} 1`);
    },
  );

  it("names the Pi exclusion of a binary file as its Pi skip reason", () => {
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
    expect(pi?.textContent).toContain(
      "skipped 1 (The file was excluded from Pi review 1)",
    );
    expect(pi?.textContent).not.toContain("Skip reasons not recorded");
  });

  it("hides recorded reasons when their count exceeds skipped coverage", () => {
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
  });

  it.each(["detector-skip", "pi-not-selected"] as const)(
    "does not attribute a %s reason to arbitrary streams",
    (reason) => {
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
      expect(
        within(list).getByText(/skipped 1 \(Skip reasons not recorded\)/),
      ).toBeDefined();
    },
  );

  it.each(["clean", "flagged"] as const)(
    "attributes a Pi detector skip to Pi for a %s file checked by OSS",
    (verdict) => {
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
    },
  );

  it("does not expose an untrusted Pi technical-skip reason", () => {
    const file = {
      path: "src/a.ts",
      verdict: "clean",
      findingIds: [],
      piStatus: "technical-skip",
      piReason: "token=synthetic-secret",
    } as unknown as ViewerFile;
    render(
      <EngineCoverage
        coverage={{ pi: { checked: 0, skipped: 1, errors: 0 } }}
        files={[file]}
      />,
    );
    const pi = screen.getByText("Pi", { selector: "abbr" }).closest("li");
    expect(pi?.textContent).toContain("skipped 1 (Skip reasons not recorded)");
    expect(pi?.textContent).not.toContain("token=synthetic-secret");
  });

  it("shows verified Pi technical-skip reasons only on Pi and marks partial missing reasons", () => {
    const files: ViewerFile[] = [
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
    render(
      <EngineCoverage
        coverage={{
          pi: { checked: 0, skipped: 2, errors: 0 },
          oss: { checked: 1, skipped: 1, errors: 0 },
        }}
        files={files}
      />,
    );
    const pi = screen.getByText("Pi", { selector: "abbr" }).closest("li");
    const oss = screen.getByText("OSS", { selector: "abbr" }).closest("li");
    expect(pi?.textContent).toContain("Pi detector skipped the file 1");
    expect(pi?.textContent).toContain("Skip reasons not recorded");
    expect(pi?.textContent).not.toContain("pi-not-selected");
    expect(oss?.textContent).not.toContain("Pi detector skipped the file");
    expect(oss?.textContent).toContain("Skip reasons not recorded");
  });
});

describe("UI minor-review regressions", () => {
  it("shows the shown-findings count as visible text in the report", () => {
    render(<FindingsPane report={report} />);
    const status = screen.getByText("1 of 1 finding shown");
    expect(status.getAttribute("role")).toBe("status");
    expect(status.classList.contains("sr-only")).toBe(false);
  });

  it("does not tick an engine that checked nothing", () => {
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
  });
});
