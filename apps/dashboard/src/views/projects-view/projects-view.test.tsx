import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { installIntersectionObserver } from "../../test-utils/fake-io.js";
import { makeScanSummary } from "../../test-utils/fixtures.js";
import { ProjectsView } from "./projects-view.js";

const testCase1 = async (): Promise<void> => {
  renderProjects();
  expect(await screen.findByText("sample-app")).toBeDefined();
  expect(screen.getByText("+12 vs previous")).toBeDefined();
  const spark = screen.getByRole("img", {
    name: /findings over the last 2 scans/,
  });
  expect(screen.getByRole("img", { name: "findings over the last 1 scan: 4" })).toBeDefined();
  expect(spark.tagName.toLowerCase()).toBe("svg");
  expect(spark.getAttribute("width")).toBe("60");
};

const testCase2 = async (): Promise<void> => {
  const { setUrl } = renderProjects();
  const card = await screen.findByRole("article", {
    name: "project sample-app",
  });
  fireEvent.click(within(card).getByRole("button", { name: "Open" }));
  expect(setUrl).toHaveBeenCalledWith({ scan: "s3" }, "push");
  fireEvent.click(within(card).getByRole("button", { name: "Scan now" }));
  expect(setUrl).toHaveBeenCalledWith(
    { view: "new", path: "/work/sample-app", scan: null, resume: null },
    "push",
  );
};

const testCase3 = async (): Promise<void> => {
  installIntersectionObserver();
  const first = makeScanSummary({ id: "s1", targetDir: "/work/a", repoName: "a" });
  const second = makeScanSummary({ id: "s2", targetDir: "/work/b", repoName: "b" });
  const listScans = vi
    .fn<DashboardApi["listScans"]>()
    .mockResolvedValueOnce({ scans: [first], total: 2 })
    .mockRejectedValueOnce(new Error("daemon down"))
    .mockResolvedValueOnce({ scans: [first], total: 2 })
    .mockResolvedValueOnce({ scans: [second], total: 2 });
  const api = {
    listScans,
    queue: vi.fn<DashboardApi["queue"]>().mockResolvedValue({ items: [], active: null }),
    cancelQueued: vi.fn<DashboardApi["cancelQueued"]>(),
  } as unknown as DashboardApi;
  render(<ProjectsView api={api} setUrl={vi.fn()} />);
  expect(await screen.findByText(/daemon down/)).toBeDefined();
  // The failed next page is requested exactly once — no retry loop.
  expect(listScans).toHaveBeenCalledTimes(2);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(listScans).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Retry loading scans" }));
  expect(await screen.findByText("b")).toBeDefined();
  expect(listScans.mock.calls.length).toBeGreaterThan(2);
};

const testCase4 = async (): Promise<void> => {
  renderProjects();
  const section = await screen.findByRole("region", { name: "Queue" });
  expect(within(section).getByText("Nothing queued")).toBeDefined();
};

const testCase5 = async (): Promise<void> => {
  const { setUrl } = renderProjects();
  const card = await screen.findByRole("article", {
    name: "project sample-app",
  });
  fireEvent.click(within(card).getByRole("button", { name: "Scan now" }));
  expect(setUrl).toHaveBeenCalledWith(
    { view: "new", path: "/work/sample-app", scan: null, resume: null },
    "push",
  );
};

const testCase6 = async (): Promise<void> => {
  const { setUrl } = renderProjects({
    items: [
      {
        ticketId: "t1",
        targetDir: "/work/sample-app",
        repoName: "sample-app",
        position: 1,
        enqueuedAt: 7,
      },
    ],
    active: { scanId: "s9", targetDir: "/work/other", repoName: "other" },
  });
  const section = await screen.findByRole("region", { name: "Queue" });
  expect(within(section).getByText("#1")).toBeDefined();
  fireEvent.click(within(section).getByRole("link", { name: "other" }));
  expect(setUrl).toHaveBeenCalledWith({ scan: "s9" }, "push");
  const card = await screen.findByRole("article", {
    name: "project sample-app",
  });
  expect(within(card).getByText("queued")).toBeDefined();
  fireEvent.click(within(card).getByRole("button", { name: "Queue scan" }));
  expect(setUrl).toHaveBeenCalledWith(
    { view: "new", path: "/work/sample-app", scan: null, resume: null },
    "push",
  );
};

const scans = [
  makeScanSummary({
    id: "s3",
    targetDir: "/work/sample-app",
    repoName: "sample-app",
    startedAt: 3000,
    status: "running",
    counts: { findings: 20, flagged: 5, files: 100 },
  }),
  makeScanSummary({
    id: "s1",
    targetDir: "/work/sample-app",
    repoName: "sample-app",
    startedAt: 1000,
    counts: { findings: 8, flagged: 2, files: 90 },
  }),
  makeScanSummary({
    id: "s2",
    targetDir: "/work/code-scanner",
    repoName: "code-scanner",
    startedAt: 2000,
    counts: { findings: 4, flagged: 1, files: 50 },
  }),
];

const renderProjects = (
  queueSnapshot: Awaited<ReturnType<DashboardApi["queue"]>> = {
    items: [],
    active: null,
  },
  rows = scans,
) => {
  installIntersectionObserver();
  const api = {
    listScans: vi.fn<DashboardApi["listScans"]>().mockResolvedValue({
      scans: rows,
      total: rows.length,
    }),
    queue: vi.fn<DashboardApi["queue"]>().mockResolvedValue(queueSnapshot),
    cancelQueued: vi.fn<DashboardApi["cancelQueued"]>().mockResolvedValue(undefined),
  } as unknown as DashboardApi;
  const setUrl = vi.fn();
  render(<ProjectsView api={api} setUrl={setUrl} />);
  return { setUrl };
};

describe("ProjectsView", () => {
  it("cards the latest scan per project with delta and sparkline", testCase1);

  it("opens the latest scan and starts a new one with the path", testCase2);

  it("pauses paging on error until Retry loading scans is clicked", testCase3);
});

describe("ProjectsView queue", () => {
  it("shows an empty queue block", testCase4);

  it("offers Scan now while the slot is free", testCase5);

  it("offers Queue scan and a queued marker while the slot is busy", testCase6);
});

describe("Latest project outcome", () => {
  it("distinguishes a failed check from a successful scan", async () => {
    renderProjects(undefined, [
      makeScanSummary({
        counts: { files: 26, flagged: 0, findings: 0 },
        coverage: { oss: { checked: 0, skipped: 0, errors: 26 } },
      }),
    ]);
    const card = await screen.findByRole("article");
    expect(card.textContent).toContain("Nothing was checked");
    expect(card.textContent).not.toContain("✓");
  });

  it("reports a lost lease even on an older server", async () => {
    renderProjects(undefined, [makeScanSummary({ status: "running", interrupted: true })]);
    expect((await screen.findByRole("article")).textContent).toContain("interrupted");
  });

  it("does not mark an entirely skipped scan as successful", async () => {
    renderProjects(undefined, [
      makeScanSummary({
        counts: { files: 2, flagged: 0, findings: 0 },
        coverage: { oss: { checked: 0, skipped: 2, errors: 0 } },
      }),
    ]);
    expect((await screen.findByRole("article")).textContent).toContain("Skipped");
  });
});
