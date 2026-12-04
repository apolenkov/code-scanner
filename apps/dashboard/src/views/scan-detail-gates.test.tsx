import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import {
  makeApiFile,
  makeDefaultUrlState,
  makeScanDetail,
} from "../test-utils/fixtures.js";
import { ScanDetailView } from "./scan-detail-view.js";

const gatedScan = () =>
  makeScanDetail({
    id: "s1",
    status: "completed",
    streams: ["pi"],
    coverage: { pi: { checked: 0, skipped: 0, errors: 0 } },
    counts: { findings: 0, flagged: 0, files: 3 },
    request: { streams: ["pi"] },
    gates: { pi: { state: "awaiting-finish", errors: 0, pendingFiles: 3 } },
  });

const makeApi = (scan: ReturnType<typeof makeScanDetail>) =>
  ({
    health: vi
      .fn<DashboardApi["health"]>()
      .mockResolvedValue({ ok: true, context: true }),
    scan: vi.fn<DashboardApi["scan"]>().mockResolvedValue(scan),
    findings: vi.fn<DashboardApi["findings"]>().mockResolvedValue({
      items: [],
      total: 0,
    }),
    files: vi.fn<DashboardApi["files"]>().mockResolvedValue({
      items: [makeApiFile({ path: "src/a.ts" })],
      total: 1,
    }),
    planned: vi.fn<DashboardApi["planned"]>().mockResolvedValue(null),
    streams: vi
      .fn<DashboardApi["streams"]>()
      .mockResolvedValue({ options: [] }),
    drift: vi.fn<DashboardApi["drift"]>().mockResolvedValue({
      headThen: null,
      headNow: null,
      filesAdded: 0,
      filesRemoved: 0,
      filesModified: 0,
    }),
    stopScan: vi.fn<DashboardApi["stopScan"]>(),
    addStream: vi.fn<DashboardApi["addStream"]>(),
    skipStream: vi
      .fn<DashboardApi["skipStream"]>()
      .mockResolvedValue({ skipped: "pi" }),
    retryStream: vi
      .fn<DashboardApi["retryStream"]>()
      .mockResolvedValue({ jobId: 3 }),
    finishSkipped: vi
      .fn<DashboardApi["finishSkipped"]>()
      .mockResolvedValue({ jobId: 5 }),
    exportReport: vi.fn<DashboardApi["exportReport"]>(),
  }) as unknown as DashboardApi;

const renderDetail = (api: DashboardApi): void => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(
    <ScanDetailView
      api={api}
      scanId="s1"
      url={{ ...makeDefaultUrlState(), scan: "s1" }}
      setUrl={vi.fn()}
    />,
  );
};

describe("ScanDetailView gate lanes", () => {
  it("finishes skipped streams and reports the honest outcome", async () => {
    const api = makeApi(gatedScan());
    renderDetail(api);
    expect(
      await screen.findByRole("button", {
        name: "Finish skipped (pi: 3 files)",
      }),
    ).toBeDefined();
    expect(
      await screen.findByText("⊘ Completed — pi skipped (3 files waiting)"),
    ).toBeDefined();
    expect(screen.queryByText(/with errors/)).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" }),
    );
    expect(vi.mocked(api.finishSkipped)).toHaveBeenCalledWith("s1");
    vi.restoreAllMocks();
  });

  it("shows no gate controls without gates from an older server", async () => {
    const api = makeApi(makeScanDetail({ id: "s1", status: "completed" }));
    renderDetail(api);
    expect(
      await screen.findByRole("button", { name: "Add stream" }),
    ).toBeDefined();
    expect(screen.queryByText("Stream gates")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    vi.restoreAllMocks();
  });
});
