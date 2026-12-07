import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { App } from "./app.js";
import { EngineCoverage } from "./engine-coverage.js";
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

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("viewer review fixes", () => {
  it("has an h1 with the repo name, a verdict headline and a skip link", () => {
    window.__SCAN_REPORT__ = report;
    render(<App />);
    expect(
      screen.getByRole("heading", { level: 1, name: "my-repo" }),
    ).toBeDefined();
    expect(screen.getByText(/1 of 2 files flagged/)).toBeDefined();
    expect(screen.getByRole("link", { name: "Skip to Results" })).toBeDefined();
  });

  it("restores the selected tab after skipping to results without overwriting the hash", async () => {
    window.__SCAN_REPORT__ = report;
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
    expect(
      screen.getByRole("tab", { name: "Files" }).getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("round-trips a selected directory longer than 128 characters", () => {
    const directory = "long-directory".repeat(12);
    const path = `${directory}/secret.ts`;
    window.__SCAN_REPORT__ = {
      ...report,
      findings: report.findings.map((finding) => ({
        ...finding,
        paths: [path],
      })),
      files: [{ path, verdict: "flagged", findingIds: ["f1"] }],
    };
    render(<App />);
    fireEvent.change(screen.getByRole("combobox", { name: "Directory" }), {
      target: { value: directory },
    });
    expect(screen.getByText("ab…yz")).toBeDefined();
    cleanup();
    render(<App />);
    const selected = screen.getByRole("combobox", { name: "Directory" });
    if (!(selected instanceof HTMLSelectElement))
      throw new TypeError("expected a directory select");
    expect(selected.value).toBe(directory);
    expect(screen.getByText("ab…yz")).toBeDefined();
    expect(screen.getByRole("status").textContent).toContain("1 of 1");
  });

  it("keeps a selected finding filter when the skip link is activated", async () => {
    window.__SCAN_REPORT__ = report;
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
    if (!(search instanceof HTMLInputElement))
      throw new TypeError("expected a search input");
    expect(search.value).toBe("ab…yz");
    expect(screen.getByText("ab…yz")).toBeDefined();
  });

  it("offers Clear filters on an empty result and announces counts", () => {
    window.__SCAN_REPORT__ = report;
    render(<App />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), {
      target: { value: "zzz" },
    });
    expect(window.location.hash).toContain("q=zzz");
    expect(screen.getByRole("status").textContent).toContain("0 of 1");
    fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
    expect(screen.getByRole("status").textContent).toContain("1 of 1");
    expect(window.location.hash).not.toContain("q=");
  });

  it("shows checked and skipped without recorded reasons, and no row for engines the scan did not select", () => {
    window.__SCAN_REPORT__ = report;
    render(<App />);
    const list = screen.getByRole("list", { name: "Coverage by engine" });
    expect(within(list).getByText(/1 checked/)).toBeDefined();
    expect(
      within(list).getByText(/skipped 1 \(Skip reasons not recorded\)/),
    ).toBeDefined();
    expect(list.textContent).not.toContain("binary 1");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(list.textContent).not.toContain("not selected");
    expect(screen.queryByText("Anonymization gateway")).toBeNull();
  });

  it("renders no engine list when the scan named no engines", () => {
    render(<EngineCoverage coverage={undefined} files={[]} />);
    expect(
      screen.queryByRole("list", { name: "Coverage by engine" }),
    ).toBeNull();
  });

  it("lists a selected engine next to the one with coverage, and skips the rest", () => {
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
  });

  it("lists a custom stream that has coverage even when the request omits it", () => {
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
  });

  it("marks selected but uncovered engines instead of not selected", () => {
    render(<EngineCoverage coverage={{}} files={[]} selected={["agw"]} />);
    expect(screen.getByText("no coverage recorded")).toBeDefined();
  });

  it("encodes severity with a glyph as well as colour", () => {
    render(<SeverityBadge severity="high" />);
    expect(screen.getByText("high").textContent).toContain("▲");
  });

  it("hides the Pi coverage row when Pi did not run", () => {
    window.__SCAN_REPORT__ = {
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
    };
    render(<App />);
    expect(screen.queryByText(/Pi mode:/)).toBeNull();
    expect(screen.queryByLabelText(/Pi mode:/)).toBeNull();
  });

  it("does not print Engine unknown when a finding has no engine", () => {
    window.__SCAN_REPORT__ = report;
    render(<App />);
    expect(screen.queryByText("Engine unknown")).toBeNull();
  });

  it("opens the Files drawer with focus and closes it on Escape back to the row", () => {
    Element.prototype.scrollIntoView = () => undefined;
    window.__SCAN_REPORT__ = report;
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
  });
});
