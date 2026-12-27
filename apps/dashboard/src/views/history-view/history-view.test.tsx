import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { ScanListPage } from "../../api/types.js";
import {
  installIntersectionObserver,
  lastIntersectionObserver,
  observedElements,
} from "../../test-utils/fake-io.js";
import { makeDefaultUrlState, makeScanDetail, makeScanSummary } from "../../test-utils/fixtures.js";
import { HistoryView } from "./history-view.js";

const testCase1 = (): void => {
  renderHistory(apiWith([page([], 0)]));
  const search = screen.getByRole("searchbox", { name: "Filter by Repo" });
  expect(search.hasAttribute("aria-label")).toBe(false);
  expect(search.closest("label")?.textContent).toContain("Filter by Repo");
};

const testCase2 = async (): Promise<void> => {
  installIntersectionObserver();
  const api = apiWith([
    page(
      [
        makeScanSummary({ id: "s1", repoName: "erp-monolith" }),
        makeScanSummary({ id: "s2", repoName: "billing-api" }),
      ],
      2,
    ),
  ]);
  renderHistory(api);
  expect(await screen.findByText("erp-monolith")).toBeDefined();
  expect(screen.getByText("billing-api")).toBeDefined();
  expect(api.listScans).toHaveBeenCalledWith(expect.objectContaining({ limit: 100, offset: 0 }));
};

const testCase3 = async (): Promise<void> => {
  installIntersectionObserver();
  const api = apiWith([
    page([makeScanSummary({ id: "s1", repoName: "erp" })], 2),
    page([makeScanSummary({ id: "s2", repoName: "billing" })], 2),
  ]);
  renderHistory(api);
  await screen.findByText("erp");
  // The sentinel observer is created in an effect after hasMore flips —
  // wait for it instead of assuming the effect already ran.
  await waitFor(() => {
    expect(lastIntersectionObserver()).not.toBeNull();
  });
  lastIntersectionObserver()?.trigger();
  expect(await screen.findByText("billing")).toBeDefined();
  await waitFor(() => {
    expect(api.listScans).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 1 }));
  });
};

const testCase4 = async (): Promise<void> => {
  installIntersectionObserver();
  const api = apiWith([page([], 0)]);
  const { setUrl } = renderHistory(api);
  await screen.findByText(/no scans/i);
  fireEvent.change(screen.getByLabelText(/filter by repo/i), {
    target: { value: "erp" },
  });
  expect(setUrl).toHaveBeenCalledWith({ repo: "erp" }, "replace");
};

const testCase5 = async (): Promise<void> => {
  installIntersectionObserver();
  const api = apiWith([page([], 0)]);
  renderHistory(api, "erp");
  await waitFor(() => {
    expect(api.listScans).toHaveBeenCalledWith(expect.objectContaining({ repo: "erp" }));
  });
};

const testCase6 = async (): Promise<void> => {
  installIntersectionObserver();
  const api = apiWith([page([], 3)]);
  const { setUrl } = renderHistory(api, "no-such-repo");
  expect(await screen.findByText(/no scans for this repo/i)).toBeDefined();
  expect(screen.queryByText(/no scans yet/i)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /clear filter/i }));
  expect(setUrl).toHaveBeenCalledWith({ repo: null }, "replace");
};

const testCase7 = async (): Promise<void> => {
  installIntersectionObserver();
  const api = apiWith([page([makeScanSummary({ id: "s1" })], 1)]);
  const { setUrl } = renderHistory(api);
  fireEvent.click(await screen.findByText("erp-monolith"));
  expect(setUrl).toHaveBeenCalledWith({ scan: "s1" }, "push");
};

const testCase8 = async (): Promise<void> => {
  installIntersectionObserver();
  const api = apiWith([
    page(
      [
        makeScanSummary({
          id: "s1",
          status: "stopped-deadline",
          stopReason: "deadline",
        }),
      ],
      1,
    ),
  ]);
  const { setUrl } = renderHistory(api);
  fireEvent.click(await screen.findByRole("button", { name: /resume/i }));
  expect(setUrl).toHaveBeenCalledWith({ view: "new", resume: "s1" }, "push");
};

const testCase9 = async (): Promise<void> => {
  installIntersectionObserver();
  const listScans = vi.fn().mockRejectedValue(new Error("daemon down"));
  const api = { listScans } as unknown as DashboardApi;
  renderHistory(api);
  expect(await screen.findByRole("alert")).toBeDefined();
  expect(screen.getByText(/daemon down/)).toBeDefined();
  // A broken daemon is not an empty history — the copy would read as a lie.
  expect(screen.queryByText(/no scans yet/i)).toBeNull();
};

const testCase10 = async (): Promise<void> => {
  installIntersectionObserver();
  const api = apiWith([
    page(
      [
        makeScanSummary({
          id: "s1",
          repoName: "sample-app",
          targetDir: "/work/sample-app",
        }),
        makeScanSummary({
          id: "s2",
          repoName: "code-scanner",
          targetDir: "/work/code-scanner",
        }),
      ],
      2,
    ),
  ]);
  renderHistory(api);
  expect(await screen.findByText(/sample-app · 1 scan/)).toBeDefined();
  expect(screen.getByText(/code-scanner · 1 scan/)).toBeDefined();
};

const testCase11 = async (): Promise<void> => {
  installIntersectionObserver();
  const api = apiWith([
    page([scan("s1", "first"), scan("s2", "last")], 4),
    page([scan("s3", "older")], 4),
    page([scan("s4", "oldest")], 4),
  ]);
  renderHistory(api);
  await screen.findByText(/last · 1 scan/);
  const button = screen.getByRole("button", { name: "Load more" });
  expect(button.closest("details")).toBeNull();
  expect([...document.querySelectorAll("details")].at(-1)?.open).toBe(false);
  fireEvent.click(button);
  await screen.findByText(/older · 1 scan/);
  await waitFor(() => {
    expect(observedElements().length).toBeGreaterThan(0);
  });
  const sentinel = observedElements().at(-1);
  expect(sentinel?.closest("details")).toBeNull();
  act(() => {
    lastIntersectionObserver()?.trigger();
  });
  await screen.findByText(/oldest · 1 scan/);
  expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
};

const testCase12 = async (): Promise<void> => {
  installIntersectionObserver();
  const api = apiWith([
    page(
      [
        makeScanSummary({
          id: "s1",
          repoName: "sample-app",
          targetDir: "/work/sample-app",
        }),
      ],
      1,
    ),
  ]);
  renderHistory(api, "sample-app");
  expect(await screen.findByText("sample-app")).toBeDefined();
  expect(document.querySelector("details")).toBeNull();
};

const testCase13 = async (): Promise<void> => {
  installIntersectionObserver();
  const api = apiWith([
    page(
      [
        makeScanSummary({
          id: "s1",
          repoName: "erp",
          targetDir: "/work/erp",
          head: "2c78a69f0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6",
        }),
        makeScanSummary({
          id: "s2",
          repoName: "erp",
          targetDir: "/work/erp",
          head: "a91c3f0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6",
        }),
      ],
      2,
    ),
  ]);
  renderHistory(api, "erp");
  expect(await screen.findByText(/2c78a69/)).toBeDefined();
  expect(screen.getAllByText(/\d{2}:\d{2}:\d{2}/).length).toBeGreaterThan(0);
  expect(screen.getByText(/#1/)).toBeDefined();
  expect(screen.getByText(/#2/)).toBeDefined();
};

const scan = (id: string, repo: string): ReturnType<typeof makeScanSummary> =>
  makeScanSummary({ id, repoName: repo, targetDir: `/repo/${repo}` });

const page = (scans: ScanListPage["scans"], total: number): ScanListPage => ({
  scans,
  total,
});

const apiWith = (pages: readonly ScanListPage[]) => {
  const listScans = vi.fn();
  pages.forEach((item) => {
    listScans.mockResolvedValueOnce(item);
  });
  return { listScans } as unknown as DashboardApi;
};

const renderHistory = (api: DashboardApi, repo: string | null = null) => {
  const setUrl = vi.fn();
  render(<HistoryView api={api} url={{ ...makeDefaultUrlState(), repo }} setUrl={setUrl} />);
  return { setUrl };
};

describe("HistoryView", () => {
  it("uses the visible native label for the repository filter", testCase1);
  it("lists scans from the first page", testCase2);

  it("appends the next page when the sentinel intersects", testCase3);

  it("writes the repo filter into the URL", testCase4);

  it("passes the repo filter to the API", testCase5);

  it("tells a filtered-out history apart from an empty one", testCase6);

  it("navigates to the scan detail on row activation", testCase7);

  it("offers resume for stopped scans", testCase8);

  it("reports a failed listing without the empty-state copy", testCase9);

  it("groups scans into one collapsible section per project", testCase10);

  it("keeps pagination reachable when the last project is collapsed", testCase11);
  it("keeps the flat list while a repo filter is active", testCase12);

  it("shows start seconds, a short commit and order for same-target rows", testCase13);
});

it("distinguishes a skipped stream from a completed history row", async () => {
  installIntersectionObserver();
  const row = makeScanSummary({
    streams: ["agw", "oss"],
    counts: { files: 2, flagged: 0, findings: 0 },
    coverage: {
      agw: { checked: 0, skipped: 2, errors: 0 },
      oss: { checked: 2, skipped: 0, errors: 0 },
    },
  });
  const detail = makeScanDetail({
    ...row,
    gates: { agw: { state: "awaiting-finish", errors: 0, pendingFiles: 2 } },
  });
  const read = vi.fn<DashboardApi["scan"]>().mockResolvedValue(detail);
  const outcome = {
    kind: "skipped",
    glyph: "⊘",
    label: "Completed — agw skipped",
    headline: "⊘ Completed — agw skipped (2 files waiting)",
  } as const;
  renderHistory({ ...apiWith([page([{ ...row, outcome }], 1)]), scan: read });
  expect(await screen.findByText("Completed — agw skipped")).toBeDefined();
  expect(screen.queryByText("✓")).toBeNull();
  expect(read).not.toHaveBeenCalled();
});
