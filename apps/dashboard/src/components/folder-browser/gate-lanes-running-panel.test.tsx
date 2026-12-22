import { render, screen, waitFor, within } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import type { StreamHandlers } from "../../hooks/use-scan-detail/use-scan-progress.js";
import { makeScanDetail } from "../../test-utils/fixtures.js";
import { RunningPanel } from "../queue-section/running-panel.js";
import { makeApi, NOW } from "./gate-lanes.fixture.js";

const stopRequest = {
  sent: false,
  error: undefined,
  errorSource: undefined,
  stop: () => undefined,
};

const panelApi = makeApi() as unknown as DashboardApi;

type OpenStream = (scanId: string, handlers: StreamHandlers) => () => void;

const renderPanel = (
  scan: ReturnType<typeof makeScanDetail>,
  openStream: OpenStream = () => () => undefined,
) =>
  render(
    <RunningPanel scan={scan} api={panelApi} stopRequest={stopRequest} openStream={openStream} />,
  );

const regions = () => ({
  tools: within(screen.getByRole("region", { name: "tools" })),
  gates: within(screen.getByRole("region", { name: "stream gates" })),
});

const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const activeJob = {
  done: 0,
  total: 4,
  files: 4,
  at: NOW,
  phase: { name: "scan" },
  perStream: { agw: { checked: 0, skipped: 0, errors: 0 } },
  gates: { agw: { state: "running", errors: 0, pendingFiles: 4 } },
} as const;

const testCase1 = (state: "skipped" | "ok" | "awaiting-finish"): void => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const scan = makeScanDetail({
    id: "s1",
    status: "running",
    startedAt: NOW - 240_000,
    streams: ["agw", "pi"],
    request: { streams: ["agw", "pi"] },
    progress: { done: 0, total: 4 },
    counts: { findings: 0, flagged: 0, files: 4 },
    coverage: {
      agw: { checked: state === "ok" ? 4 : 0, skipped: 0, errors: 0 },
      pi: { checked: 0, skipped: 0, errors: 0 },
    },
    gates: {
      agw: { state, errors: 0, pendingFiles: state === "ok" ? 0 : 4 },
      pi: { state: "running", errors: 0, pendingFiles: 4 },
    },
  });
  renderPanel(scan);
  const { tools, gates } = regions();
  expect(gates.getByText(/agw ·/).textContent).not.toContain("stalled");
  expect(tools.getByText(/agw ·/).textContent).not.toContain("stalled");
  expect(gates.getByText(/pi ·/).textContent).toContain("stalled");
  expect(gates.getAllByRole("button", { name: "Skip" })).toHaveLength(1);
  expect(screen.getByRole("status").textContent).not.toContain("agw stalled");
};

const testCase2 = (state: "errors" | "retrying"): void => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const scan = makeScanDetail({
    id: "s1",
    status: "running",
    startedAt: NOW - 240_000,
    request: { streams: ["agw"] },
    streams: ["agw"],
    counts: { findings: 0, flagged: 0, files: 4 },
    progress: { done: 4, total: 4 },
    coverage: { agw: { checked: 0, skipped: 0, errors: 4 } },
    gates: { agw: { state, errors: 4, pendingFiles: 4 } },
  });
  renderPanel(scan);
  const { tools, gates } = regions();
  expect(tools.getByText(/agw ·/).textContent).toContain("stalled");
  expect(gates.getByText(/agw ·/).textContent).toContain("stalled");
  expect(gates.getByRole("button", { name: "Skip" })).toBeDefined();
};

/** Renders a running AGW stream that stopped reporting; resolves with its stream handlers. */
const renderStalledAgw = async (
  status: "completed" | "stopped-deadline",
): Promise<StreamHandlers> => {
  const handlers = Promise.withResolvers<StreamHandlers>();
  const scan = makeScanDetail({
    status,
    startedAt: NOW - 240_000,
    streams: ["agw"],
    request: { streams: ["agw"] },
    activeJob: {
      ...activeJob,
      done: 1,
      perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
      streamActivity: { agw: NOW - 240_000 },
      gates: { agw: { state: "running", errors: 0, pendingFiles: 3 } },
    },
  });
  renderPanel(scan, (_id, next) => {
    handlers.resolve(next);
    return () => undefined;
  });
  return waitFor(() => handlers.promise);
};

const testCase3 = async (status: "completed" | "stopped-deadline"): Promise<void> => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const next = await renderStalledAgw(status);
  const { tools, gates } = regions();
  expect(tools.getByText(/agw ·/).textContent).toContain("stalled");
  expect(gates.getByText(/agw ·/).textContent).toContain("stalled");
  expect(gates.getByRole("button", { name: "Skip" })).toBeDefined();
  act(() => {
    next.onDone({ status: "stopped-manual", at: NOW });
  });
  expect(tools.getByText(/agw ·/).textContent).toContain("stopped short");
  expect(gates.queryByRole("button", { name: "Skip" })).toBeNull();
};

const finishedAgwScan = () =>
  makeScanDetail({
    status: "completed",
    startedAt: NOW - 600_000,
    streams: ["agw"],
    request: { streams: ["agw"] },
    activeJob,
  });

const testCase4 = async (): Promise<void> => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  const handlers = Promise.withResolvers<StreamHandlers>();
  const scan = finishedAgwScan();
  const openStream: OpenStream = (_id, next) => {
    handlers.resolve(next);
    return () => undefined;
  };
  const props = { scan, api: panelApi, stopRequest, openStream };
  const view = render(<RunningPanel {...props} pendingJobId={7} />);
  await advance(0);
  const tools = within(screen.getByRole("region", { name: "tools" }));
  expect(tools.getByText(/agw ·/).textContent).not.toContain("stalled");
  await advance(90_000);
  const next = await handlers.promise;
  act(() => {
    next.onProgress({ ...activeJob, at: Date.now() });
  });
  const fresh = { ...activeJob, at: Date.now() };
  view.rerender(<RunningPanel {...props} scan={{ ...scan, activeJob: fresh }} pendingJobId={7} />);
  await advance(60_000);
  expect(tools.getByText(/agw ·/).textContent).toContain("stalled");
  view.rerender(<RunningPanel {...props} pendingJobId={8} />);
  expect(tools.getByText(/agw ·/).textContent).not.toContain("stalled");
};

describe("RunningPanel terminal lane aging", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(["skipped", "ok", "awaiting-finish"] as const)(
    "does not age a %s gate while another stream runs",
    testCase1,
  );

  it.each(["errors", "retrying"] as const)(
    "keeps stalled %s tails actionable after their errors were counted",
    testCase2,
  );
});

describe("RunningPanel active job lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(["completed", "stopped-deadline"] as const)(
    "ages the active job on a saved %s scan until its done event",
    testCase3,
  );
});

describe("RunningPanel active job baseline", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("ages an observed job without inheriting the saved scan or resetting on progress", testCase4);
});
