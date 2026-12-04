import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { StreamHandlers } from "../hooks/use-scan-progress.js";
import { makeScanDetail } from "../test-utils/fixtures.js";
import { RunningPanel } from "./running-panel.js";

const makeApi = () =>
  ({
    scan: vi.fn<DashboardApi["scan"]>(),
    stopScan: vi.fn<DashboardApi["stopScan"]>(),
  }) as unknown as DashboardApi;

describe("RunningPanel ETA", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows the ETA next to the progress bar once the speed is known", async () => {
    const api = makeApi();
    let handlers: StreamHandlers | null = null;
    const openStream = (_scanId: string, next: StreamHandlers) => {
      handlers = next;
      return () => undefined;
    };
    const scan = makeScanDetail({
      id: "s1",
      status: "running",
      progress: { done: 10, total: 100 },
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    // Samples carry their own `at`; pin the wall clock to the newest one so
    // the estimate is still inside the 60 s window.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(10_000);
    render(
      <RunningPanel
        scan={scan}
        api={api}
        stopRequest={{
          sent: false,
          error: undefined,
          errorSource: undefined,
          stop: () => undefined,
        }}
        openStream={openStream}
      />,
    );
    await waitFor(() => expect(handlers).not.toBeNull());
    act(() => {
      handlers?.onProgress({
        done: 10,
        total: 100,
        perStream: {},
        phase: { name: "scan" },
        at: 0,
      });
      handlers?.onProgress({
        done: 20,
        total: 100,
        perStream: {},
        phase: { name: "scan" },
        at: 10_000,
      });
    });
    // 10 files in 10 s, 80 left -> ~80 s -> ~1 min.
    expect(await screen.findByText(/^ETA/)).toBeDefined();
  });

  it("hides the ETA once progress goes quiet past the window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const api = makeApi();
    let handlers: StreamHandlers | null = null;
    const openStream = (_scanId: string, next: StreamHandlers) => {
      handlers = next;
      return () => undefined;
    };
    const scan = makeScanDetail({
      id: "s1",
      status: "running",
      progress: { done: 10, total: 100 },
    });
    render(
      <RunningPanel
        scan={scan}
        api={api}
        stopRequest={{
          sent: false,
          error: undefined,
          errorSource: undefined,
          stop: () => undefined,
        }}
        openStream={openStream}
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => {
      for (const [done, at] of [
        [10, 0],
        [20, 10_000],
      ] as const) {
        handlers?.onProgress({
          done,
          total: 100,
          perStream: {},
          phase: { name: "scan" },
          at,
        });
      }
    });
    expect(screen.getByText(/^ETA/)).toBeDefined();
    // No further events: only the wall clock moves past the 60 s window.
    act(() => {
      vi.advanceTimersByTime(90_000);
    });
    expect(screen.queryByText(/^ETA/)).toBeNull();
  });
});

describe("RunningPanel stalled streams", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(["stalled", "failed"] as const)(
    "announces a %s transition before the routine throttle expires",
    async (state) => {
      vi.useFakeTimers();
      vi.setSystemTime(1_000_000);
      let handlers: StreamHandlers | null = null;
      const openStream = (_scanId: string, next: StreamHandlers) => {
        handlers = next;
        return () => undefined;
      };
      render(
        <RunningPanel
          scan={makeScanDetail({
            id: "s1",
            status: "running",
            startedAt: Date.now(),
            progress: { done: 10, total: 100 },
            counts: { files: 100, findings: 0, flagged: 0 },
            coverage: { agw: { checked: 10, skipped: 0, errors: 0 } },
            request: { streams: ["agw"] },
          })}
          api={makeApi()}
          stopRequest={{
            sent: false,
            error: undefined,
            errorSource: undefined,
            stop: () => undefined,
          }}
          openStream={openStream}
        />,
        { reactStrictMode: true },
      );
      const region = screen.getByRole("status");
      expect(region.textContent).not.toContain(state);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      act(() => {
        handlers?.onProgress({
          done: state === "failed" ? 100 : 10,
          total: 100,
          perStream: {
            agw: {
              checked: state === "failed" ? 0 : 10,
              skipped: 0,
              errors: state === "failed" ? 100 : 0,
            },
          },
          phase: { name: "scan" },
          at: Date.now(),
          streamActivity: {
            agw: Date.now() - (state === "stalled" ? 200_000 : 0),
          },
        });
        vi.advanceTimersByTime(0);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(region.textContent).toContain(`agw ${state}`);
      const announced = region.textContent;
      act(() => {
        handlers?.onProgress({
          done: state === "failed" ? 101 : 11,
          total: state === "failed" ? 101 : 100,
          files: state === "failed" ? 101 : 100,
          perStream: {
            agw: {
              checked: state === "failed" ? 0 : 11,
              skipped: 0,
              errors: state === "failed" ? 101 : 0,
            },
          },
          phase: { name: "scan" },
          at: Date.now(),
          streamActivity: {
            agw: Date.now() - (state === "stalled" ? 200_000 : 0),
          },
        });
      });
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(region.textContent).toBe(announced);
      expect(screen.getAllByRole("status")).toHaveLength(1);
    },
  );

  it("marks a stream without movement as text", async () => {
    const api = makeApi();
    let handlers: StreamHandlers | null = null;
    const openStream = (_scanId: string, next: StreamHandlers) => {
      handlers = next;
      return () => undefined;
    };
    const scan = makeScanDetail({
      id: "s1",
      status: "running",
      progress: { done: 10, total: 100 },
      request: { streams: ["agw"] },
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <RunningPanel
        scan={scan}
        api={api}
        stopRequest={{
          sent: false,
          error: undefined,
          errorSource: undefined,
          stop: () => undefined,
        }}
        openStream={openStream}
      />,
    );
    await waitFor(() => expect(handlers).not.toBeNull());
    const now = Date.now();
    act(() => {
      handlers?.onProgress({
        done: 10,
        total: 100,
        perStream: { agw: { checked: 10, skipped: 0, errors: 0 } },
        phase: { name: "scan" },
        at: now,
        streamActivity: { agw: now - 200_000 },
      });
    });
    expect(await screen.findByText("agw · stalled")).toBeDefined();
    const quiet = await screen.findByText(/no result for 3 min/);
    expect(quiet.getAttribute("role")).toBeNull();
  });

  it("shows no movement once the clock passes the threshold without new events", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const api = makeApi();
    let handlers: StreamHandlers | null = null;
    const openStream = (_scanId: string, next: StreamHandlers) => {
      handlers = next;
      return () => undefined;
    };
    const scan = makeScanDetail({
      id: "s1",
      status: "running",
      progress: { done: 10, total: 100 },
      request: { streams: ["agw"] },
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <RunningPanel
        scan={scan}
        api={api}
        stopRequest={{
          sent: false,
          error: undefined,
          errorSource: undefined,
          stop: () => undefined,
        }}
        openStream={openStream}
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(handlers).not.toBeNull();
    const at = Date.now();
    act(() => {
      handlers?.onProgress({
        done: 10,
        total: 100,
        perStream: { agw: { checked: 10, skipped: 0, errors: 0 } },
        phase: { name: "scan" },
        at,
        streamActivity: { agw: at },
      });
    });
    expect(screen.queryByText(/stalled/)).toBeNull();
    // The stream goes quiet: no new events, only the wall clock moves.
    act(() => {
      vi.advanceTimersByTime(150_000);
    });
    expect(
      screen.getByText(/no result for 2 min/).getAttribute("role"),
    ).toBeNull();
  });

  it("flags a stalled stream while other streams keep sending events", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const api = makeApi();
    let handlers: StreamHandlers | null = null;
    const openStream = (_scanId: string, next: StreamHandlers) => {
      handlers = next;
      return () => undefined;
    };
    const scan = makeScanDetail({
      id: "s1",
      status: "running",
      progress: { done: 10, total: 100 },
    });
    render(
      <RunningPanel
        scan={scan}
        api={api}
        stopRequest={{
          sent: false,
          error: undefined,
          errorSource: undefined,
          stop: () => undefined,
        }}
        openStream={openStream}
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const agwStalledAt = Date.now();
    // Re-renders every 10 s must not freeze the clock: oss keeps moving,
    // agw stays at its last activity time.
    for (let step = 1; step <= 15; step += 1) {
      act(() => {
        vi.advanceTimersByTime(10_000);
        handlers?.onProgress({
          done: 10 + step,
          total: 100,
          perStream: {
            agw: { checked: 5, skipped: 0, errors: 0 },
            oss: { checked: step, skipped: 0, errors: 0 },
          },
          phase: { name: "scan" },
          at: Date.now(),
          streamActivity: { agw: agwStalledAt, oss: Date.now() },
        });
      });
    }
    expect(screen.getByText("agw · stalled")).toBeDefined();
    expect(screen.getByText("oss · running")).toBeDefined();
    expect(screen.getByText(/no result for 2 min/)).toBeDefined();
    expect(
      screen
        .getAllByText(/stalled/)
        .every((node) => node.getAttribute("role") === null),
    ).toBe(true);
  });

  it("leaves streams without an activity entry unmarked", async () => {
    const api = makeApi();
    let handlers: StreamHandlers | null = null;
    const openStream = (_scanId: string, next: StreamHandlers) => {
      handlers = next;
      return () => undefined;
    };
    const scan = makeScanDetail({
      id: "s1",
      status: "running",
      progress: { done: 10, total: 100 },
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <RunningPanel
        scan={scan}
        api={api}
        stopRequest={{
          sent: false,
          error: undefined,
          errorSource: undefined,
          stop: () => undefined,
        }}
        openStream={openStream}
      />,
    );
    await waitFor(() => expect(handlers).not.toBeNull());
    // pi has counters but never moved yet: no entry, no stall flag.
    const now = Date.now();
    act(() => {
      handlers?.onProgress({
        done: 10,
        total: 100,
        perStream: {
          agw: { checked: 10, skipped: 0, errors: 0 },
          pi: { checked: 0, skipped: 0, errors: 0 },
        },
        phase: { name: "scan" },
        at: now,
        streamActivity: { agw: now - 200_000 },
      });
    });
    expect(await screen.findByText("agw · stalled")).toBeDefined();
    expect(screen.queryByText(/pi · stalled/)).toBeNull();
    // The only live region is the shared one — lane notes stay plain text.
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(
      screen.getByText(/no result for 3 min/).closest('[role="status"]'),
    ).toBeNull();
  });

  it("marks nothing once the scan is no longer running", async () => {
    const api = makeApi();
    let handlers: StreamHandlers | null = null;
    const openStream = (_scanId: string, next: StreamHandlers) => {
      handlers = next;
      return () => undefined;
    };
    const scan = makeScanDetail({ id: "s1", status: "completed" });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <RunningPanel
        scan={scan}
        api={api}
        stopRequest={{
          sent: false,
          error: undefined,
          errorSource: undefined,
          stop: () => undefined,
        }}
        openStream={openStream}
      />,
    );
    await waitFor(() => expect(handlers).not.toBeNull());
    const now = Date.now();
    act(() => {
      handlers?.onProgress({
        done: 10,
        total: 100,
        perStream: { agw: { checked: 10, skipped: 0, errors: 0 } },
        phase: { name: "scan" },
        at: now,
        streamActivity: { agw: now - 600_000 },
      });
    });
    await waitFor(() => expect(screen.queryByText(/stalled/)).toBeNull());
  });
});

describe("RunningPanel stop", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const renderPanel = (stopRequest?: {
    sent: boolean;
    error: Error | undefined;
    stop: () => void;
  }) => {
    const api = makeApi();
    const stop = vi.fn();
    const openStream = (_scanId: string, next: StreamHandlers) => {
      queueMicrotask(() =>
        next.onProgress({
          done: 10,
          total: 100,
          perStream: { agw: { checked: 10, skipped: 0, errors: 0 } },
          phase: { name: "scan" },
          at: Date.now(),
        }),
      );
      return () => undefined;
    };
    render(
      <RunningPanel
        scan={makeScanDetail({
          id: "s1",
          status: "running",
          progress: { done: 10, total: 100 },
        })}
        api={api}
        stopRequest={{
          sent: stopRequest?.sent ?? false,
          error: stopRequest?.error,
          errorSource: stopRequest?.error === undefined ? undefined : "panel",
          stop: stopRequest?.stop ?? stop,
        }}
        openStream={openStream}
      />,
    );
    return { stop };
  };

  it("confirms inline with focus on Keep running", async () => {
    const { stop } = renderPanel();
    const ask = await screen.findByRole("button", { name: "Stop scan" });
    fireEvent.click(ask);
    const keep = await screen.findByRole("button", { name: "Keep running" });
    expect(document.activeElement).toBe(keep);
    expect(stop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("backs out of the confirmation without stopping", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Stop scan" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep running" }),
    );
    expect(
      await screen.findByRole("button", { name: "Stop scan" }),
    ).toBeDefined();
  });

  it("announces external notes through the single live region", async () => {
    const api = makeApi();
    const openStream = (_scanId: string, _next: StreamHandlers) => () =>
      undefined;
    render(
      <RunningPanel
        scan={makeScanDetail({
          id: "s1",
          status: "running",
          progress: { done: 10, total: 100 },
        })}
        api={api}
        stopRequest={{
          sent: false,
          error: undefined,
          errorSource: undefined,
          stop: () => undefined,
        }}
        openStream={openStream}
        announcement="Copied"
      />,
    );
    const regions = await screen.findAllByRole("status");
    expect(regions).toHaveLength(1);
    // External notes flush on the next 1 s ticker pass: allow the
    // interval plus full-suite load instead of racing the 1 s default.
    expect(
      await screen.findByText("Copied", {}, { timeout: 5000 }),
    ).toBeDefined();
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });
});
