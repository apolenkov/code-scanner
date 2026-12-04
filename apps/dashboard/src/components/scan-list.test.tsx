import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  FakeIntersectionObserver,
  installIntersectionObserver,
} from "../test-utils/fake-io.js";
import { makeScanSummary } from "../test-utils/fixtures.js";
import { ScanList } from "./scan-list.js";

const scans = [
  makeScanSummary({ id: "s1", repoName: "erp-monolith" }),
  makeScanSummary({ id: "s2", repoName: "billing-api", status: "running" }),
];

describe("ScanList", () => {
  it("renders one row per scan with repo, status and counts", () => {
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
  });

  it("shows Completed with errors instead of completed when a stream failed", () => {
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
  });

  it("calls onLoadMore when the sentinel intersects", () => {
    installIntersectionObserver();
    const onLoadMore = vi.fn();
    render(
      <ScanList
        scans={scans}
        hasMore={true}
        onLoadMore={onLoadMore}
        onOpen={() => undefined}
      />,
    );
    FakeIntersectionObserver.last?.trigger();
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("does not request more pages when hasMore is false", () => {
    installIntersectionObserver();
    const onLoadMore = vi.fn();
    render(
      <ScanList
        scans={scans}
        hasMore={false}
        onLoadMore={onLoadMore}
        onOpen={() => undefined}
      />,
    );
    expect(FakeIntersectionObserver.last).toBeNull();
  });

  it("opens a scan on row activation", () => {
    installIntersectionObserver();
    const onOpen = vi.fn();
    render(
      <ScanList
        scans={scans}
        hasMore={false}
        onLoadMore={() => undefined}
        onOpen={onOpen}
      />,
    );
    fireEvent.click(screen.getByText("erp-monolith"));
    expect(onOpen).toHaveBeenCalledWith("s1");
  });

  it.each([
    { name: "ctrl", init: { ctrlKey: true } },
    { name: "meta", init: { metaKey: true } },
    { name: "shift", init: { shiftKey: true } },
    { name: "alt", init: { altKey: true } },
    { name: "middle button", init: { button: 1 } },
  ])("leaves a $name click on a row to the browser", ({ init }) => {
    installIntersectionObserver();
    const onOpen = vi.fn();
    render(
      <ScanList
        scans={scans}
        hasMore={false}
        onLoadMore={() => undefined}
        onOpen={onOpen}
      />,
    );
    fireEvent.click(screen.getByText("erp-monolith"), init);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("labels an interrupted row and offers resume", () => {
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
  });

  it("does not infer reveal mode from a history summary", () => {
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
  });

  it("labels Resume per row and offers an explicit Load more button", () => {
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
    expect(
      screen.getByRole("button", { name: /^Resume scan erp / }),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("shows engine tags and severity counts as badges", () => {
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
  });

  it("shows start seconds and a short commit next to the name", () => {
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
  });

  it("numbers rows with the same target", () => {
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
  });
});
