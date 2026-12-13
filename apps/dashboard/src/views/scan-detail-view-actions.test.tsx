import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StreamHandlers } from "../hooks/use-scan-progress.js";
import { makeScanDetail } from "../test-utils/fixtures.js";
import { makeApi, renderDetail } from "./scan-detail-view.fixture.js";

describe("ScanDetailView", () => {
  beforeEach(() => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("navigates to the prefilled new-scan form on resume", async () => {
    const api = makeApi(
      makeScanDetail({
        id: "s1",
        status: "stopped-deadline",
        stopReason: "deadline",
      }),
    );
    const { setUrl } = renderDetail(api);
    fireEvent.click(
      await screen.findByRole("button", { name: /resume scan/i }),
    );
    expect(setUrl).toHaveBeenCalledWith(
      { view: "new", resume: "s1", scan: null },
      "push",
    );
  });

  it("offers Resume — not a live panel — for an interrupted scan", async () => {
    const api = makeApi(
      makeScanDetail({ id: "s1", status: "running", interrupted: true }),
    );
    const { setUrl } = renderDetail(api);
    expect(await screen.findByText("Failed")).toBeDefined();
    expect(screen.queryByLabelText("live progress")).toBeNull();
    expect(screen.queryByRole("button", { name: /stop scan/i })).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", { name: /resume scan/i }),
    );
    expect(setUrl).toHaveBeenCalledWith(
      { view: "new", resume: "s1", scan: null },
      "push",
    );
  });

  it("refreshes to interrupted when the lease dies mid-view", async () => {
    vi.useFakeTimers();
    const api = makeApi();
    vi.mocked(api.scan)
      .mockResolvedValueOnce(
        makeScanDetail({
          id: "s1",
          status: "running",
          activeJob: {
            done: 20,
            total: 100,
            perStream: {},
            phase: { name: "scan groups" },
            at: Date.parse("2026-09-24T10:00:00Z"),
          },
        }),
      )
      .mockResolvedValue(
        makeScanDetail({
          id: "s1",
          status: "running",
          interrupted: true,
          activeJob: null,
        }),
      );
    const streams: { handlers: StreamHandlers }[] = [];
    renderDetail(api, {}, (_scanId, handlers) => {
      streams.push({ handlers });
      return () => undefined;
    });
    // Plain fake timers: RTL's findBy* cannot drive vitest clocks, so each
    // async hop is flushed explicitly inside act instead of racing
    // shouldAdvanceTime's real-time ticking (the CI flake source).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByLabelText("live progress")).toBeDefined();
    act(() => {
      streams[0]?.handlers.onError();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("Failed")).toBeDefined();
    expect(screen.queryByLabelText("live progress")).toBeNull();
    expect(screen.queryByRole("button", { name: /stop scan/i })).toBeNull();
    expect(screen.getByRole("button", { name: /resume scan/i })).toBeDefined();
  });

  it("opens the add-stream dialog from the header", async () => {
    renderDetail(makeApi());
    fireEvent.click(await screen.findByRole("button", { name: /add stream/i }));
    expect(await screen.findByRole("dialog")).toBeDefined();
    expect(await screen.findByText("AGW service")).toBeDefined();
  });

  it("offers the missing gitleaks tool after an OSS FIO scan", async () => {
    const api = makeApi(
      makeScanDetail({
        id: "s1",
        streams: ["oss"],
        request: { streams: ["oss"], ossTools: ["fio"] },
        runs: [
          {
            runId: 1,
            kind: "scan",
            status: "completed",
            startedAt: 1,
          },
        ],
      }),
      [
        {
          id: "oss",
          label: "oss rules",
          kind: "detector",
          tools: ["gitleaks", "fio"],
          preflight: { ok: true },
        },
      ],
    );
    renderDetail(api, {}, () => () => undefined);
    fireEvent.click(await screen.findByRole("button", { name: /add stream/i }));
    fireEvent.click(await screen.findByRole("button", { name: /gitleaks/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /run gitleaks/i }),
    );
    await waitFor(() =>
      expect(api.addStream).toHaveBeenCalledWith("s1", {
        detectorId: "oss",
        ossTools: ["gitleaks"],
      }),
    );
  });

  it("exports a completed scan and shows the saved directory", async () => {
    const api = makeApi();
    renderDetail(api);
    fireEvent.click(
      await screen.findByRole("button", { name: /export report/i }),
    );
    await waitFor(() => expect(api.exportReport).toHaveBeenCalledWith("s1"));
    expect(await screen.findByText("/reports/export")).toBeDefined();
  });

  it("opens the dialog straight at drift confirm for ?add=<stream>", async () => {
    renderDetail(makeApi(), { add: "agw" });
    expect(await screen.findByRole("dialog")).toBeDefined();
    expect(await screen.findByText(/matches the scan/i)).toBeDefined();
  });

  it("labels reveal scans as metadata-only", async () => {
    renderDetail(makeApi(makeScanDetail({ id: "s1", reveal: true })));
    expect(await screen.findByText(/metadata only/i)).toBeDefined();
  });

  it("shows live progress and reloads the detail when the stream ends", async () => {
    const detail = makeScanDetail({
      id: "s1",
      status: "running",
      progress: { done: 40, total: 100 },
    });
    const api = makeApi(detail);
    const handlers: { current: StreamHandlers | null } = { current: null };
    const openStream = (_scanId: string, next: StreamHandlers) => {
      handlers.current = next;
      return () => undefined;
    };
    renderDetail(api, {}, openStream);
    expect(await screen.findByLabelText("live progress")).toBeDefined();
    // The live panel's DOM commits before the openStream passive effect runs,
    // so wait for the subscription, then deliver done inside act (CI flake).
    await waitFor(() => expect(handlers.current).not.toBeNull());
    act(() => {
      handlers.current?.onDone({
        status: "completed",
        at: Date.parse("2026-09-23T06:00:00.000Z"),
      });
    });
    await waitFor(() =>
      expect(vi.mocked(api.scan).mock.calls.length).toBeGreaterThanOrEqual(2),
    );
  });

  it("offers a single Stop in the live panel", async () => {
    const api = makeApi(makeScanDetail({ id: "s1", status: "running" }));
    const { container } = renderDetail(api, {}, () => () => undefined);
    await screen.findByLabelText("live progress");
    expect(screen.getAllByRole("button", { name: /stop scan/i })).toHaveLength(
      1,
    );
    const header = container.querySelector("header");
    expect(
      header === null
        ? null
        : within(header).queryByRole("button", { name: /stop scan/i }),
    ).toBeNull();
  });

  it("shows an error when the live panel's Stop request fails", async () => {
    const api = makeApi(makeScanDetail({ id: "s1", status: "running" }));
    vi.mocked(api.stopScan).mockRejectedValue(new Error("stop refused"));
    renderDetail(api, {}, () => () => undefined);
    const panel = await screen.findByLabelText("live progress");
    fireEvent.click(within(panel).getByRole("button", { name: /stop scan/i }));
    fireEvent.click(within(panel).getByRole("button", { name: "Stop" }));
    const alert = await within(panel).findByRole("alert");
    expect(alert.textContent).toContain("stop refused");
    // The button must not stay stuck in "stopping…".
    expect(within(panel).queryByText("Stopping…")).toBeNull();
  });

  it("collapses a rapid double confirm into one POST, then retries", async () => {
    const api = makeApi(makeScanDetail({ id: "s1", status: "running" }));
    let rejectStop: ((reason: Error) => void) | undefined;
    vi.mocked(api.stopScan).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectStop = reject;
        }),
    );
    renderDetail(api, {}, () => () => undefined);
    const panel = await screen.findByLabelText("live progress");

    // The inline confirm gates the POST: a second confirm click while the
    // first request is in flight must not reach a second POST.
    fireEvent.click(within(panel).getByRole("button", { name: /stop scan/i }));
    const confirmStop = within(panel).getByRole("button", {
      name: "Stop",
    });
    fireEvent.click(confirmStop);
    fireEvent.click(confirmStop);
    await waitFor(() => expect(api.stopScan).toHaveBeenCalledTimes(1));

    // A failed stop announces once inside the panel and recovers.
    await act(async () => {
      rejectStop?.(new Error("stop refused"));
      await Promise.resolve();
    });
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toContain("stop refused");
    expect(within(panel).queryByText(/stopping/i)).toBeNull();

    // Retry from the same control issues a fresh POST on the same state.
    vi.mocked(api.stopScan).mockResolvedValue({ status: "stopping" });
    fireEvent.click(within(panel).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(api.stopScan).toHaveBeenCalledTimes(2));
  });

  it("keeps a terminal scan observable and stoppable while add-stream is active", async () => {
    const api = makeApi(
      makeScanDetail({
        id: "s1",
        status: "stopped-deadline",
        stopReason: "deadline",
        activeJob: {
          done: 40,
          total: 100,
          perStream: { agw: { checked: 40, skipped: 0, errors: 0 } },
          phase: { name: "add-stream agw" },
          at: Date.parse("2026-09-23T07:10:00.000Z"),
        },
      }),
    );
    renderDetail(api, {}, () => () => undefined);
    expect(await screen.findByLabelText("live progress")).toBeDefined();
    expect(screen.getAllByRole("button", { name: /stop scan/i })).toHaveLength(
      1,
    );
  });

  it("announces clipboard feedback on a completed scan", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    renderDetail(makeApi(), { file: "src/a.ts" });
    expect(await screen.findByText("erp-monolith")).toBeDefined();
    expect(screen.queryByLabelText("live progress")).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", { name: /copy path:line/i }),
    );
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("src/a.ts"));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveProperty(
        "textContent",
        "Copied",
      ),
    );
  });

  it("announces clipboard failure on a completed scan", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    renderDetail(makeApi(), { file: "src/a.ts" });
    fireEvent.click(
      await screen.findByRole("button", { name: /copy path:line/i }),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveProperty(
        "textContent",
        "Copy failed",
      ),
    );
  });
});
