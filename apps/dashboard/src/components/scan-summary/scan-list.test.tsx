import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { installIntersectionObserver, lastIntersectionObserver } from "../../test-utils/fake-io.js";
import { makeScanSummary } from "../../test-utils/fixtures.js";
import { ScanList } from "./scan-list.js";

const testCase1 = (): void => {
  installIntersectionObserver();
  render(
    <ScanList
      scans={scans}
      hasMore={false}
      onLoadMore={() => undefined}
      onOpen={() => undefined}
    />,
  );
  expect(screen.getByText("erp-monolith")).toBeDefined();
  expect(screen.getByText("billing-api")).toBeDefined();
  expect(screen.getByText("completed")).toBeDefined();
  expect(screen.getByText("running")).toBeDefined();
};

const testCase2 = (): void => {
  installIntersectionObserver();
  render(
    <ScanList
      scans={[
        makeScanSummary({
          id: "s-err",
          repoName: "erp-monolith",
          status: "completed",
          streams: ["agw", "oss"],
          counts: {
            findings: 0,
            flagged: 0,
            files: 26,
            bySeverity: { high: 0, medium: 0, low: 0 },
          },
          coverage: {
            agw: { checked: 0, skipped: 0, errors: 26 },
            oss: { checked: 26, skipped: 0, errors: 0 },
          },
        }),
      ]}
      hasMore={false}
      onLoadMore={() => undefined}
      onOpen={() => undefined}
    />,
  );
  expect(screen.getByText("Completed with errors")).toBeDefined();
  expect(screen.queryByText(/^completed$/)).toBeNull();
};

const testCase3 = (): void => {
  installIntersectionObserver();
  const onLoadMore = vi.fn();
  render(
    <ScanList scans={scans} hasMore={true} onLoadMore={onLoadMore} onOpen={() => undefined} />,
  );
  lastIntersectionObserver()?.trigger();
  expect(onLoadMore).toHaveBeenCalledTimes(1);
};

const testCase4 = (): void => {
  installIntersectionObserver();
  const onLoadMore = vi.fn();
  render(
    <ScanList scans={scans} hasMore={false} onLoadMore={onLoadMore} onOpen={() => undefined} />,
  );
  expect(lastIntersectionObserver()).toBeNull();
};

const testCase5 = (): void => {
  installIntersectionObserver();
  const onOpen = vi.fn();
  render(<ScanList scans={scans} hasMore={false} onLoadMore={() => undefined} onOpen={onOpen} />);
  fireEvent.click(screen.getByText("erp-monolith"));
  expect(onOpen).toHaveBeenCalledWith("s1");
};

const testCase6 = (): void => {
  installIntersectionObserver();
  const onResume = vi.fn();
  render(
    <ScanList
      scans={[
        makeScanSummary({
          id: "s9",
          repoName: "crashed-repo",
          status: "running",
          interrupted: true,
        }),
      ]}
      hasMore={false}
      onLoadMore={() => undefined}
      onOpen={() => undefined}
      onResume={onResume}
    />,
  );
  expect(screen.getByText("interrupted")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /resume scan/i }));
  expect(onResume).toHaveBeenCalledWith("s9");
};

const testCase7 = (): void => {
  installIntersectionObserver();
  const summary = makeScanSummary({ id: "s3" });
  render(
    <ScanList
      scans={[summary]}
      hasMore={false}
      onLoadMore={() => undefined}
      onOpen={() => undefined}
    />,
  );
  expect(screen.queryByText(/metadata only/i)).toBeNull();
};

const testCase8 = (): void => {
  installIntersectionObserver();
  const onLoadMore = vi.fn();
  render(
    <ScanList
      scans={[
        makeScanSummary({
          id: "s3",
          repoName: "erp",
          status: "stopped-manual",
        }),
      ]}
      hasMore={true}
      onLoadMore={onLoadMore}
      onOpen={() => undefined}
      onResume={() => undefined}
    />,
  );
  expect(screen.getByRole("button", { name: /^Resume scan erp / })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  expect(onLoadMore).toHaveBeenCalledTimes(1);
};

const testCase9 = (): void => {
  installIntersectionObserver();
  render(
    <ScanList
      scans={[
        makeScanSummary({
          id: "s4",
          streams: ["agw", "oss"],
          counts: {
            findings: 5,
            flagged: 2,
            files: 9,
            bySeverity: { high: 2, medium: 3, low: 0 },
          },
        }),
      ]}
      hasMore={false}
      onLoadMore={() => undefined}
      onOpen={() => undefined}
    />,
  );
  expect(screen.getByText("Anonymization gateway")).toBeDefined();
  expect(screen.getByText("OSS")).toBeDefined();
  expect(screen.getByText("high")).toBeDefined();
  expect(screen.getByText("medium")).toBeDefined();
  expect(screen.queryByText("low")).toBeNull();
};

const testCase10 = (): void => {
  installIntersectionObserver();
  render(
    <ScanList
      scans={[
        makeScanSummary({
          id: "s1",
          repoName: "erp-monolith",
          head: "2c78a69f0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6",
          startedAt: Date.parse("2026-09-22T23:04:05.000Z"),
        }),
      ]}
      hasMore={false}
      onLoadMore={() => undefined}
      onOpen={() => undefined}
    />,
  );
  expect(screen.getByText(/2c78a69/)).toBeDefined();
  expect(screen.getByText(/\d{2}:\d{2}:\d{2}/)).toBeDefined();
};

const testCase11 = (): void => {
  installIntersectionObserver();
  render(
    <ScanList
      scans={[
        makeScanSummary({
          id: "s1",
          repoName: "erp",
          targetDir: "/work/erp",
        }),
        makeScanSummary({
          id: "s2",
          repoName: "erp",
          targetDir: "/work/erp",
        }),
      ]}
      hasMore={false}
      onLoadMore={() => undefined}
      onOpen={() => undefined}
    />,
  );
  expect(screen.getByText(/#1/)).toBeDefined();
  expect(screen.getByText(/#2/)).toBeDefined();
};

const scans = [
  makeScanSummary({ id: "s1", repoName: "erp-monolith" }),
  makeScanSummary({ id: "s2", repoName: "billing-api", status: "running" }),
];

describe("ScanList", () => {
  it("renders one row per scan with repo, status and counts", testCase1);

  it("shows Completed with errors instead of completed when a stream failed", testCase2);

  it("calls onLoadMore when the sentinel intersects", testCase3);

  it("does not request more pages when hasMore is false", testCase4);

  it("opens a scan on row activation", testCase5);

  it.each([
    { name: "ctrl", init: { ctrlKey: true } },
    { name: "meta", init: { metaKey: true } },
    { name: "shift", init: { shiftKey: true } },
    { name: "alt", init: { altKey: true } },
    { name: "middle button", init: { button: 1 } },
  ])("leaves a $name click on a row to the browser", ({ init }) => {
    installIntersectionObserver();
    const onOpen = vi.fn();
    render(<ScanList scans={scans} hasMore={false} onLoadMore={() => undefined} onOpen={onOpen} />);
    fireEvent.click(screen.getByText("erp-monolith"), init);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("labels an interrupted row and offers resume", testCase6);

  it("does not infer reveal mode from a history summary", testCase7);

  it("labels Resume per row and offers an explicit Load more button", testCase8);

  it("shows engine tags and severity counts as badges", testCase9);

  it("shows start seconds and a short commit next to the name", testCase10);

  it("numbers rows with the same target", testCase11);
});

it("does not show a stale 100 percent next to a live retry", () => {
  installIntersectionObserver();
  const row = makeScanSummary({
    outcome: {
      kind: "running",
      label: "Running — gitleaks",
      glyph: "●",
      headline: "● Running — gitleaks",
    },
  });
  render(
    <ScanList
      scans={[row]}
      hasMore={false}
      onLoadMore={() => undefined}
      onOpen={() => undefined}
    />,
  );
  expect(screen.queryByText(/100%/u)).toBeNull();
});

it("does not certify aggregate-only legacy history", () => {
  installIntersectionObserver();
  const row = makeScanSummary({ coverage: { oss: { checked: 1284, skipped: 0, errors: 0 } } });
  render(
    <ScanList
      scans={[row]}
      hasMore={false}
      onLoadMore={() => undefined}
      onOpen={() => undefined}
    />,
  );
  expect(screen.queryByText("✓")).toBeNull();
});
