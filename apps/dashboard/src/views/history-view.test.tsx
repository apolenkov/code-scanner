import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { ScanListPage } from "../api/types.js";
import {
  FakeIntersectionObserver,
  installIntersectionObserver,
} from "../test-utils/fake-io.js";
import {
  makeDefaultUrlState,
  makeScanSummary,
} from "../test-utils/fixtures.js";
import { HistoryView } from "./history-view.js";

const page = (scans: ScanListPage["scans"], total: number): ScanListPage => ({
  scans,
  total,
});

const apiWith = (pages: readonly ScanListPage[]) => {
  const listScans = vi.fn();
  for (const item of pages) {
    listScans.mockResolvedValueOnce(item);
  }
  return { listScans } as unknown as DashboardApi;
};

const renderHistory = (api: DashboardApi, repo: string | null = null) => {
  const setUrl = vi.fn();
  render(
    <HistoryView
      api={api}
      url={{ ...makeDefaultUrlState(), repo }}
      setUrl={setUrl}
    />,
  );
  return { setUrl };
};

describe("HistoryView", () => {
  it("uses the visible native label for the repository filter", () => {
    renderHistory(apiWith([page([], 0)]));
    const search = screen.getByRole("searchbox", { name: "Filter by Repo" });
    expect(search.hasAttribute("aria-label")).toBe(false);
    expect(search.closest("label")?.textContent).toContain("Filter by Repo");
  });
  it("lists scans from the first page", async () => {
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
    expect(api.listScans).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 100, offset: 0 }),
    );
  });

  it("appends the next page when the sentinel intersects", async () => {
    installIntersectionObserver();
    const api = apiWith([
      page([makeScanSummary({ id: "s1", repoName: "erp" })], 2),
      page([makeScanSummary({ id: "s2", repoName: "billing" })], 2),
    ]);
    renderHistory(api);
    await screen.findByText("erp");
    // The sentinel observer is created in an effect after hasMore flips —
    // wait for it instead of assuming the effect already ran.
    await waitFor(() => expect(FakeIntersectionObserver.last).not.toBeNull());
    FakeIntersectionObserver.last?.trigger();
    expect(await screen.findByText("billing")).toBeDefined();
    await waitFor(() =>
      expect(api.listScans).toHaveBeenLastCalledWith(
        expect.objectContaining({ offset: 1 }),
      ),
    );
  });

  it("writes the repo filter into the URL", async () => {
    installIntersectionObserver();
    const api = apiWith([page([], 0)]);
    const { setUrl } = renderHistory(api);
    await screen.findByText(/no scans/i);
    fireEvent.change(screen.getByLabelText(/filter by repo/i), {
      target: { value: "erp" },
    });
    expect(setUrl).toHaveBeenCalledWith({ repo: "erp" }, "replace");
  });

  it("passes the repo filter to the API", async () => {
    installIntersectionObserver();
    const api = apiWith([page([], 0)]);
    renderHistory(api, "erp");
    await waitFor(() =>
      expect(api.listScans).toHaveBeenCalledWith(
        expect.objectContaining({ repo: "erp" }),
      ),
    );
  });

  it("tells a filtered-out history apart from an empty one", async () => {
    installIntersectionObserver();
    const api = apiWith([page([], 3)]);
    const { setUrl } = renderHistory(api, "no-such-repo");
    expect(await screen.findByText(/no scans for this repo/i)).toBeDefined();
    expect(screen.queryByText(/no scans yet/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /clear filter/i }));
    expect(setUrl).toHaveBeenCalledWith({ repo: null }, "replace");
  });

  it("navigates to the scan detail on row activation", async () => {
    installIntersectionObserver();
    const api = apiWith([page([makeScanSummary({ id: "s1" })], 1)]);
    const { setUrl } = renderHistory(api);
    fireEvent.click(await screen.findByText("erp-monolith"));
    expect(setUrl).toHaveBeenCalledWith({ scan: "s1" }, "push");
  });

  it("offers resume for stopped scans", async () => {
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
  });

  it("reports a failed listing without the empty-state copy", async () => {
    installIntersectionObserver();
    const listScans = vi.fn().mockRejectedValue(new Error("daemon down"));
    const api = { listScans } as unknown as DashboardApi;
    renderHistory(api);
    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByText(/daemon down/)).toBeDefined();
    // A broken daemon is not an empty history — the copy would read as a lie.
    expect(screen.queryByText(/no scans yet/i)).toBeNull();
  });

  it("groups scans into one collapsible section per project", async () => {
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
  });

  it("keeps pagination reachable when the last project is collapsed", async () => {
    installIntersectionObserver();
    const observe = vi.spyOn(FakeIntersectionObserver.prototype, "observe");
    const api = apiWith([
      page(
        [
          makeScanSummary({
            id: "s1",
            repoName: "first",
            targetDir: "/repo/first",
          }),
          makeScanSummary({
            id: "s2",
            repoName: "last",
            targetDir: "/repo/last",
          }),
        ],
        4,
      ),
      page(
        [
          makeScanSummary({
            id: "s3",
            repoName: "older",
            targetDir: "/repo/older",
          }),
        ],
        4,
      ),
      page(
        [
          makeScanSummary({
            id: "s4",
            repoName: "oldest",
            targetDir: "/repo/oldest",
          }),
        ],
        4,
      ),
    ]);
    renderHistory(api);
    await screen.findByText(/last · 1 scan/);
    const button = screen.getByRole("button", { name: "Load more" });
    expect(button.closest("details")).toBeNull();
    expect([...document.querySelectorAll("details")].at(-1)?.open).toBe(false);
    fireEvent.click(button);
    await screen.findByText(/older · 1 scan/);
    await waitFor(() => expect(observe).toHaveBeenCalled());
    const sentinel = observe.mock.calls.at(-1)?.[0];
    expect(sentinel?.closest("details")).toBeNull();
    act(() => {
      FakeIntersectionObserver.last?.trigger();
    });
    await screen.findByText(/oldest · 1 scan/);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });
  it("keeps the flat list while a repo filter is active", async () => {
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
  });

  it("shows start seconds, a short commit and order for same-target rows", async () => {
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
  });
});
