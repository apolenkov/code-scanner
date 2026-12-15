// Accessibility tests for report tabs, drawer layout and filter breakpoints.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "../analysis-evidence/app.js";
import { FilterBar } from "../analysis-evidence/filters.js";
import { FileDrawer } from "../file-drawer.js";
import type { ReportData } from "./model.js";

const report: ReportData = {
  schemaVersion: 1,
  findings: [],
  files: [{ path: "src/a.ts", verdict: "clean", findingIds: [] }],
};

const setReport = (value: ReportData): void => {
  vi.stubGlobal("__SCAN_REPORT__", value);
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const testNativeMainTabs = (): void => {
  setReport(report);
  render(<App />);
  const main = screen.getByRole("main");
  expect(main.getAttribute("role")).toBeNull();
  expect(main.contains(screen.getByRole("tablist"))).toBe(true);
  const panel = screen.getByRole("tabpanel");
  expect(main.contains(panel)).toBe(true);
  expect(panel.getAttribute("aria-labelledby")).toBe("tab-findings");
  expect(screen.getByRole("tab", { name: "Findings" }).getAttribute("aria-controls")).toBe(
    panel.id,
  );
};

const testRovingTabindex = (): void => {
  setReport(report);
  render(<App />);
  const findings = screen.getByRole("tab", { name: "Findings" });
  const files = screen.getByRole("tab", { name: "Files" });
  expect(findings.tabIndex).toBe(0);
  expect(files.tabIndex).toBe(-1);
  findings.focus();
  fireEvent.keyDown(findings, { key: "ArrowRight" });
  expect(document.activeElement).toBe(files);
  expect(files.getAttribute("aria-selected")).toBe("false");
  fireEvent.click(files);
  expect(files.getAttribute("aria-selected")).toBe("true");
  expect(files.tabIndex).toBe(0);
  expect(findings.tabIndex).toBe(-1);
  fireEvent.keyDown(files, { key: "ArrowRight" });
  expect(document.activeElement).toBe(findings);
  fireEvent.keyDown(findings, { key: "End" });
  expect(document.activeElement).toBe(files);
  fireEvent.keyDown(files, { key: "Home" });
  expect(document.activeElement).toBe(findings);
};

describe("report tabs", () => {
  it("keeps native main, with the tablist and a tabpanel inside it", testNativeMainTabs);

  it("uses roving tabindex and arrow/Home/End focus with manual activation", testRovingTabindex);
});

const testDrawerNarrowLayout = (): void => {
  render(
    <FileDrawer
      file={{
        path: `${"a/".repeat(100)}f.ts`,
        verdict: "clean",
        findingIds: [],
      }}
      findings={[]}
      excerptMode="masked"
      onClose={vi.fn()}
    />,
  );
  const path = screen.getByText(/f\.ts$/, { selector: "span" });
  expect(path.className).toContain("min-w-0");
  expect(path.className).toContain("break-all");
  const close = screen.getByRole("button", { name: "Close" });
  expect(close.className).toContain("shrink-0");
  // 24px minimum touch target (WCAG 2.5.8); jsdom has no layout, so the class is the proof.
  expect(close.className).toContain("min-h-6");
};

describe("FileDrawer narrow layout", () => {
  it("lets a long path shrink and wrap and keeps close from shrinking", testDrawerNarrowLayout);
});

const testFilterBarReopens = (): void => {
  const matches = vi.fn(() => false);
  const addEventListener = vi.fn<(event: string, listener: () => void) => void>();
  const media = {
    get matches() {
      return matches();
    },
    addEventListener,
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("matchMedia", () => media);
  const { container } = render(
    <FilterBar>
      <span>controls</span>
    </FilterBar>,
  );
  const details = container.querySelector("details");
  expect(details?.open).toBe(false);
  const listener = addEventListener.mock.calls[0]?.[1];
  matches.mockReturnValue(true);
  act(() => {
    listener?.();
  });
  expect(details?.open).toBe(true);
};

const testFilterBarWithoutWindow = (): void => {
  // `typeof window.matchMedia` throws when `window` itself is missing — a
  // bare `typeof` only protects the identifier it names; the initializer
  // runs during the render, so this is a hard crash without the guard.
  vi.stubGlobal("window", undefined);
  expect(() =>
    renderToString(
      <FilterBar>
        <span>controls</span>
      </FilterBar>,
    ),
  ).not.toThrow();
};

describe("FilterBar breakpoint", () => {
  it("re-opens the panel when the viewport widens", testFilterBarReopens);

  it("renders without a window object instead of throwing", testFilterBarWithoutWindow);
});
