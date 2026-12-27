import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { ApiScanDetail } from "../../api/types.js";
import type { OpenStream, StreamHandlers } from "../../hooks/scan-detail/use-scan-progress.js";
import { makeApiFile, makeDefaultUrlState, makeScanDetail } from "../../test-utils/fixtures.js";
import { ScanDetailView } from "./scan-detail-view.js";

const testCase1 = async (): Promise<void> => {
  const api = makeApi(gatedScan());
  renderDetail(api);
  expect(
    await screen.findByRole("button", {
      name: "Finish skipped (pi: 3 files)",
    }),
  ).toBeDefined();
  expect(await screen.findByText("⊘ Completed — pi skipped (3 files waiting)")).toBeDefined();
  expect(screen.queryByText(/with errors/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" }));
  expect(vi.mocked(api.finishSkipped)).toHaveBeenCalledWith("s1");
  vi.restoreAllMocks();
};

const testCase2 = async (): Promise<void> => {
  const api = makeApi(makeScanDetail({ id: "s1", status: "completed" }));
  renderDetail(api);
  expect(await screen.findByRole("button", { name: "Add stream" })).toBeDefined();
  expect(screen.queryByText("Stream gates")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
  vi.restoreAllMocks();
};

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
    health: vi.fn<DashboardApi["health"]>().mockResolvedValue({ ok: true, context: true }),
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
    streams: vi.fn<DashboardApi["streams"]>().mockResolvedValue({ options: [] }),
    drift: vi.fn<DashboardApi["drift"]>().mockResolvedValue({
      headThen: null,
      headNow: null,
      filesAdded: 0,
      filesRemoved: 0,
      filesModified: 0,
    }),
    stopScan: vi.fn<DashboardApi["stopScan"]>(),
    addStream: vi.fn<DashboardApi["addStream"]>(),
    skipStream: vi.fn<DashboardApi["skipStream"]>().mockResolvedValue({ skipped: "pi" }),
    retryStream: vi.fn<DashboardApi["retryStream"]>().mockResolvedValue({ jobId: 3 }),
    finishSkipped: vi.fn<DashboardApi["finishSkipped"]>().mockResolvedValue({ jobId: 5 }),
    exportReport: vi.fn<DashboardApi["exportReport"]>(),
  }) as unknown as DashboardApi;

const renderDetail = (api: DashboardApi, openStream?: OpenStream): void => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(
    <ScanDetailView
      api={api}
      {...(openStream === undefined ? {} : { openStream })}
      scanId="s1"
      url={{ ...makeDefaultUrlState(), scan: "s1" }}
      setUrl={vi.fn()}
    />,
  );
};

describe("ScanDetailView gate lanes", () => {
  it("finishes skipped streams and reports the honest outcome", testCase1);

  it("shows no gate controls without gates from an older server", testCase2);
});

const twoStreams = (): ApiScanDetail => {
  const waiting = { state: "awaiting-finish", errors: 0, pendingFiles: 2 } as const;
  const skipped = { checked: 0, skipped: 2, errors: 0 };
  return makeScanDetail({
    id: "s1",
    streams: ["agw", "oss"],
    request: { streams: ["agw", "oss"] },
    counts: { files: 2, flagged: 0, findings: 0 },
    coverage: { agw: skipped, oss: skipped },
    gates: { agw: waiting, oss: waiting },
  });
};

const activeTail = (detectorId: string, runId: number): ApiScanDetail => {
  const scan = twoStreams();
  return {
    ...scan,
    runs: [{ runId, detectorId, kind: "stream", status: "running", startedAt: runId }],
    activeJob: { done: 0, total: 2, perStream: {}, at: runId, phase: { name: detectorId } },
  };
};

const chainedProgress = () => {
  const first = Promise.withResolvers<StreamHandlers>();
  const second = Promise.withResolvers<StreamHandlers>();
  const open = vi
    .fn<OpenStream>()
    .mockImplementationOnce((_id, handlers) => {
      first.resolve(handlers);
      return vi.fn();
    })
    .mockImplementation((_id, handlers) => {
      second.resolve(handlers);
      return vi.fn();
    });
  return { first, second, open };
};

const betweenJobs = (): ApiScanDetail => ({
  ...twoStreams(),
  runs: [{ runId: 5, detectorId: "agw", kind: "stream", status: "completed", startedAt: 5 }],
  activeJob: { done: 0, total: 0, perStream: {}, at: 6, phase: { name: "preflight" } },
});

const finishFirst = async (preflight: boolean) => {
  const { first, second, open } = chainedProgress();
  const api = makeApi(twoStreams());
  renderDetail(api, open);
  const finish = await screen.findByRole("button", { name: /Finish skipped/ });
  vi.mocked(api.scan).mockResolvedValue(activeTail("agw", 5));
  fireEvent.click(finish);
  const agw = await first.promise;
  await waitFor(() => {
    expect(api.scan).toHaveBeenCalledTimes(2);
  });
  if (preflight) vi.mocked(api.scan).mockResolvedValueOnce(betweenJobs());
  vi.mocked(api.scan).mockResolvedValue(activeTail("oss", 6));
  act(() => {
    agw.onDone({ status: "completed", at: 6 });
  });
  await waitFor(() => {
    expect(open).toHaveBeenCalledTimes(2);
  });
  return { api, oss: await second.promise };
};

it.each([true, false])(
  "follows both jobs after one Finish skipped click (preflight: %s)",
  async (preflight) => {
    const { api, oss } = await finishFirst(preflight);
    expect(screen.getByText(preflight ? "● Running" : "● Running — 0 of 2 settled")).toBeDefined();
    const checked = { checked: 2, skipped: 0, errors: 0 };
    vi.mocked(api.scan).mockResolvedValue(
      makeScanDetail({
        ...twoStreams(),
        gates: {},
        coverage: { agw: checked, oss: checked },
      }),
    );
    act(() => {
      oss.onDone({ status: "completed", at: 7 });
    });
    expect(await screen.findByText("✓ Completed — 2 tools checked 2 files")).toBeDefined();
    expect(screen.queryByLabelText("live progress")).toBeNull();
    expect(screen.queryByRole("button", { name: /Finish skipped/ })).toBeNull();
    expect(api.finishSkipped).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  },
);

it("refreshes a live retry even without local job progress", async () => {
  const pi = { state: "retrying", errors: 0, pendingFiles: 3, activeRetry: true } as const;
  const api = makeApi({ ...gatedScan(), gates: { pi } });
  renderDetail(api, () => () => undefined);
  expect(await screen.findByText("● Running — pi: 3 files remaining")).toBeDefined();
  vi.mocked(api.scan).mockResolvedValue(gatedScan());
  expect(
    await screen.findByText(/pi skipped \(3 files waiting\)/, {}, { timeout: 4000 }),
  ).toBeDefined();
  vi.restoreAllMocks();
});
