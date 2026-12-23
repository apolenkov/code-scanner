import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import type { ProgressDto } from "../../api/types.js";
import type { OpenStream, StreamHandlers } from "../../hooks/use-scan-detail/use-scan-progress.js";
import { makeScanDetail } from "../../test-utils/fixtures.js";
import { RunningPanel } from "./running-panel.js";

type StopRequest = React.ComponentProps<typeof RunningPanel>["stopRequest"];

const defaultStopRequest: StopRequest = {
  sent: false,
  error: undefined,
  errorSource: undefined,
  stop: () => undefined,
};

const makeApi = () =>
  ({
    scan: vi.fn<DashboardApi["scan"]>(),
    stopScan: vi.fn<DashboardApi["stopScan"]>(),
  }) as unknown as DashboardApi;

const runningScan = (
  overrides: Parameters<typeof makeScanDetail>[0] = {},
): ReturnType<typeof makeScanDetail> =>
  makeScanDetail({
    id: "s1",
    status: "running",
    progress: { done: 10, total: 100 },
    ...overrides,
  });

const progressOf = (done: number, options: Partial<ProgressDto> = {}): ProgressDto => ({
  done,
  total: 100,
  perStream: {},
  phase: { name: "scan" },
  at: Date.now(),
  ...options,
});

const handlerStream = () => {
  const recorded = vi.fn<(handlers: StreamHandlers) => void>();
  const openStream: OpenStream = (_scanId, next) => {
    recorded(next);
    return () => undefined;
  };
  const latest = (): StreamHandlers | undefined => recorded.mock.calls.at(-1)?.[0];
  return { openStream, latest };
};

const mustLatest = (latest: () => StreamHandlers | undefined): StreamHandlers => {
  const handlers = latest();
  if (handlers === undefined) {
    throw new Error("expected stream handlers");
  }
  return handlers;
};

const microtaskOpenStream: OpenStream = (_scanId, next) => {
  queueMicrotask(() => {
    next.onProgress(progressOf(10, { perStream: { agw: { checked: 10, skipped: 0, errors: 0 } } }));
  });
  return () => undefined;
};

interface PanelOptions {
  readonly scan: ReturnType<typeof makeScanDetail>;
  readonly api?: DashboardApi;
  readonly openStream?: OpenStream;
  readonly stopRequest?: StopRequest;
  readonly announcement?: string;
  readonly strict?: boolean;
}

const renderPanel = ({
  scan,
  api = makeApi(),
  openStream = () => () => undefined,
  stopRequest = defaultStopRequest,
  announcement,
  strict = false,
}: PanelOptions) =>
  render(
    <RunningPanel
      scan={scan}
      api={api}
      stopRequest={stopRequest}
      openStream={openStream}
      {...(announcement === undefined ? {} : { announcement })}
    />,
    strict ? { reactStrictMode: true } : undefined,
  );

const STALL_FIRST = {
  stalled: { done: 10, total: 100, checked: 10, errors: 0 },
  failed: { done: 100, total: 100, checked: 0, errors: 100 },
} as const;

const STALL_SECOND = {
  stalled: { done: 11, total: 100, checked: 11, errors: 0 },
  failed: { done: 101, total: 101, checked: 0, errors: 101 },
} as const;

const STALL_OFFSET = { stalled: 200_000, failed: 0 } as const;

const stallProgress = (state: "stalled" | "failed", phase: "first" | "second"): ProgressDto => {
  const values = phase === "first" ? STALL_FIRST[state] : STALL_SECOND[state];
  return progressOf(values.done, {
    total: values.total,
    ...(phase === "second" ? { files: values.total } : {}),
    perStream: {
      agw: { checked: values.checked, skipped: 0, errors: values.errors },
    },
    streamActivity: { agw: Date.now() - STALL_OFFSET[state] },
  });
};

const stalledScan = () =>
  makeScanDetail({
    id: "s1",
    status: "running",
    startedAt: Date.now(),
    progress: { done: 10, total: 100 },
    counts: { files: 100, findings: 0, flagged: 0 },
    coverage: { agw: { checked: 10, skipped: 0, errors: 0 } },
    request: { streams: ["agw"] },
  });

const testCase1 = async (): Promise<void> => {
  const api = makeApi();
  const { latest, openStream } = handlerStream();
  const scan = runningScan();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  // Samples carry their own `at`; pin the wall clock to the newest one so
  // the estimate is still inside the 60 s window.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(10_000);
  renderPanel({ scan, api, openStream });
  const next = mustLatest(latest);
  act(() => {
    next.onProgress(progressOf(10, { at: 0 }));
    next.onProgress(progressOf(20, { at: 10_000 }));
  });
  // 10 files in 10 s, 80 left -> ~80 s -> ~1 min.
  expect(await screen.findByText(/^ETA/)).toBeDefined();
};

const testCase2 = async (): Promise<void> => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const api = makeApi();
  const { latest, openStream } = handlerStream();
  renderPanel({ scan: runningScan(), api, openStream });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  const next = mustLatest(latest);
  act(() => {
    next.onProgress(progressOf(10, { at: 0 }));
    next.onProgress(progressOf(20, { at: 10_000 }));
  });
  expect(screen.getByText(/^ETA/)).toBeDefined();
  // No further events: only the wall clock moves past the 60 s window.
  act(() => {
    vi.advanceTimersByTime(90_000);
  });
  expect(screen.queryByText(/^ETA/)).toBeNull();
};

const testCase3 = async (state: "stalled" | "failed"): Promise<void> => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const { latest, openStream } = handlerStream();
  renderPanel({ scan: stalledScan(), openStream, strict: true });
  const region = screen.getByRole("status");
  expect(region.textContent).not.toContain(state);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  const next = latest();
  if (next === undefined) throw new Error("expected stream handlers");
  act(() => {
    next.onProgress(stallProgress(state, "first"));
    vi.advanceTimersByTime(0);
  });
  await act(async () => {
    await Promise.resolve();
  });
  expect(region.textContent).toContain(`agw ${state}`);
  const announced = region.textContent;
  act(() => {
    next.onProgress(stallProgress(state, "second"));
  });
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(region.textContent).toBe(announced);
  expect(screen.getAllByRole("status")).toHaveLength(1);
};

const testCase4 = async (): Promise<void> => {
  const api = makeApi();
  const { latest, openStream } = handlerStream();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  renderPanel({ scan: runningScan({ request: { streams: ["agw"] } }), api, openStream });
  const next = mustLatest(latest);
  const now = Date.now();
  act(() => {
    next.onProgress(
      progressOf(10, {
        perStream: { agw: { checked: 10, skipped: 0, errors: 0 } },
        streamActivity: { agw: now - 200_000 },
      }),
    );
  });
  expect(await screen.findByText("agw · stalled")).toBeDefined();
  const quiet = await screen.findByText(/no result for 3 min/);
  expect(quiet.getAttribute("role")).toBeNull();
};

const testCase5 = async (): Promise<void> => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const api = makeApi();
  const { latest, openStream } = handlerStream();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  renderPanel({ scan: runningScan({ request: { streams: ["agw"] } }), api, openStream });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  const next = mustLatest(latest);
  const at = Date.now();
  act(() => {
    next.onProgress(
      progressOf(10, {
        perStream: { agw: { checked: 10, skipped: 0, errors: 0 } },
        streamActivity: { agw: at },
      }),
    );
  });
  expect(screen.queryByText(/stalled/)).toBeNull();
  // The stream goes quiet: no new events, only the wall clock moves.
  act(() => {
    vi.advanceTimersByTime(150_000);
  });
  expect(screen.getByText(/no result for 2 min/).getAttribute("role")).toBeNull();
};

const sendMixedProgress = (next: StreamHandlers, stalledAt: number): void => {
  Array.from({ length: 15 }, (_, index) => index + 1).forEach((step) => {
    act(() => {
      vi.advanceTimersByTime(10_000);
      next.onProgress(
        progressOf(10 + step, {
          perStream: {
            agw: { checked: 5, skipped: 0, errors: 0 },
            oss: { checked: step, skipped: 0, errors: 0 },
          },
          streamActivity: { agw: stalledAt, oss: Date.now() },
        }),
      );
    });
  });
};

const testCase6 = async (): Promise<void> => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const api = makeApi();
  const { latest, openStream } = handlerStream();
  renderPanel({ scan: runningScan(), api, openStream });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  const next = mustLatest(latest);
  // Re-renders every 10 s must not freeze the clock: oss keeps moving,
  // agw stays at its last activity time.
  sendMixedProgress(next, Date.now());
  expect(screen.getByText("agw · stalled")).toBeDefined();
  expect(screen.getByText("oss · running")).toBeDefined();
  expect(screen.getByText(/no result for 2 min/)).toBeDefined();
  expect(screen.getAllByText(/stalled/).every((node) => node.getAttribute("role") === null)).toBe(
    true,
  );
};

const testCase7 = async (): Promise<void> => {
  const api = makeApi();
  const { latest, openStream } = handlerStream();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  renderPanel({ scan: runningScan(), api, openStream });
  const next = mustLatest(latest);
  // pi has counters but never moved yet: no entry, no stall flag.
  const now = Date.now();
  act(() => {
    next.onProgress(
      progressOf(10, {
        perStream: {
          agw: { checked: 10, skipped: 0, errors: 0 },
          pi: { checked: 0, skipped: 0, errors: 0 },
        },
        streamActivity: { agw: now - 200_000 },
      }),
    );
  });
  expect(await screen.findByText("agw · stalled")).toBeDefined();
  expect(screen.queryByText(/pi · stalled/)).toBeNull();
  // The only live region is the shared one — lane notes stay plain text.
  expect(screen.getAllByRole("status")).toHaveLength(1);
  expect(screen.getByText(/no result for 3 min/).closest('[role="status"]')).toBeNull();
};

const testCase8 = async (): Promise<void> => {
  const api = makeApi();
  const { latest, openStream } = handlerStream();
  const scan = makeScanDetail({ id: "s1", status: "completed" });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  renderPanel({ scan, api, openStream });
  const next = mustLatest(latest);
  const now = Date.now();
  act(() => {
    next.onProgress(
      progressOf(10, {
        perStream: { agw: { checked: 10, skipped: 0, errors: 0 } },
        streamActivity: { agw: now - 600_000 },
      }),
    );
  });
  await waitFor(() => {
    expect(screen.queryByText(/stalled/)).toBeNull();
  });
};

const testCase9 = async (): Promise<void> => {
  const stop = vi.fn();
  renderPanel({
    scan: runningScan(),
    openStream: microtaskOpenStream,
    stopRequest: { ...defaultStopRequest, stop },
  });
  const ask = await screen.findByRole("button", { name: "Stop scan" });
  fireEvent.click(ask);
  const keep = await screen.findByRole("button", { name: "Keep running" });
  expect(document.activeElement).toBe(keep);
  expect(stop).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(stop).toHaveBeenCalledTimes(1);
};

const testCase10 = async (): Promise<void> => {
  renderPanel({ scan: runningScan(), openStream: microtaskOpenStream });
  fireEvent.click(await screen.findByRole("button", { name: "Stop scan" }));
  fireEvent.click(await screen.findByRole("button", { name: "Keep running" }));
  expect(await screen.findByRole("button", { name: "Stop scan" })).toBeDefined();
};

const testCase11 = async (): Promise<void> => {
  renderPanel({ scan: runningScan(), announcement: "Copied" });
  const regions = await screen.findAllByRole("status");
  expect(regions).toHaveLength(1);
  // External notes flush on the next 1 s ticker pass: allow the
  // interval plus full-suite load instead of racing the 1 s default.
  expect(await screen.findByText("Copied", {}, { timeout: 5000 })).toBeDefined();
  expect(screen.getAllByRole("status")).toHaveLength(1);
};

describe("RunningPanel ETA", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows the ETA next to the progress bar once the speed is known", testCase1);

  it("hides the ETA once progress goes quiet past the window", testCase2);
});

describe("RunningPanel stalled streams", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(["stalled", "failed"] as const)(
    "announces a %s transition before the routine throttle expires",
    testCase3,
  );

  it("marks a stream without movement as text", testCase4);

  it("shows no movement once the clock passes the threshold without new events", testCase5);

  it("flags a stalled stream while other streams keep sending events", testCase6);

  it("leaves streams without an activity entry unmarked", testCase7);

  it("marks nothing once the scan is no longer running", testCase8);
});

describe("RunningPanel stop", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("confirms inline with focus on Keep running", testCase9);

  it("backs out of the confirmation without stopping", testCase10);

  it("announces external notes through the single live region", testCase11);
});
