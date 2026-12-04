import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { GateDto } from "../api/types.js";
import type { StreamHandlers } from "../hooks/use-scan-progress.js";
import { makeScanDetail } from "../test-utils/fixtures.js";
import { GateLanes } from "./gate-lanes.js";
import { RunningPanel } from "./running-panel.js";

type GateApi = Pick<
  DashboardApi,
  "skipStream" | "retryStream" | "finishSkipped"
>;

const NOW = 1_000_000;

const gatesOf = (
  lanes: Readonly<Record<string, GateDto>>,
): Readonly<Record<string, GateDto>> => lanes;

const makeApi = (): GateApi & {
  skipStream: ReturnType<typeof vi.fn<GateApi["skipStream"]>>;
  retryStream: ReturnType<typeof vi.fn<GateApi["retryStream"]>>;
  finishSkipped: ReturnType<typeof vi.fn<GateApi["finishSkipped"]>>;
} => ({
  skipStream: vi
    .fn<GateApi["skipStream"]>()
    .mockResolvedValue({ skipped: "pi" }),
  retryStream: vi.fn<GateApi["retryStream"]>().mockResolvedValue({ jobId: 3 }),
  finishSkipped: vi
    .fn<GateApi["finishSkipped"]>()
    .mockResolvedValue({ jobId: 5 }),
});

const renderLanes = (
  api: GateApi,
  gates: Readonly<Record<string, GateDto>>,
  status: "running" | "completed" = "completed",
  interrupted = false,
) =>
  render(
    <GateLanes
      scanId="s1"
      status={status}
      gates={gates}
      selected={["agw", "pi", "oss"]}
      streamActivity={{ pi: NOW - 1000 }}
      now={NOW}
      sinceAt={NOW - 10_000}
      api={api}
      interrupted={interrupted}
    />,
  );

describe("GateLanes rows", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("words every gate state with glyph and plain error phrase", () => {
    renderLanes(
      makeApi(),
      gatesOf({
        agw: { state: "running", errors: 0, pendingFiles: 3 },
        pi: {
          state: "errors",
          errors: 2,
          pendingFiles: 2,
          lastError: "agw-auth",
        },
        oss: { state: "ok", errors: 0, pendingFiles: 0 },
      }),
    );
    expect(screen.getByText(/agw · running/)).toBeDefined();
    expect(screen.getByText(/pi · 2 errors/)).toBeDefined();
    expect(screen.getByText(/oss · ok/)).toBeDefined();
    expect(screen.getByText(/rejected the credentials/)).toBeDefined();
    expect(screen.queryByText(/agw-auth/)).toBeNull();
  });

  it("reads skipped, awaiting and retrying lanes", () => {
    renderLanes(
      makeApi(),
      gatesOf({
        agw: { state: "skipped", errors: 0, pendingFiles: 2 },
        pi: { state: "awaiting-finish", errors: 0, pendingFiles: 3 },
        oss: {
          state: "retrying",
          errors: 1,
          pendingFiles: 1,
          attempt: 2,
          maxAttempts: 3,
        },
      }),
    );
    expect(screen.getByText(/agw · skipped/)).toBeDefined();
    expect(screen.getByText(/pi · awaiting finish/)).toBeDefined();
    expect(screen.getByText(/oss · retrying 2\/3/)).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" }),
    ).toBeDefined();
  });

  it("renders nothing without gates from an older server", () => {
    const { container } = render(
      <GateLanes
        scanId="s1"
        status="completed"
        selected={["oss"]}
        now={NOW}
        sinceAt={NOW - 10_000}
        api={makeApi()}
      />,
    );
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("GateLanes retry", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("retries the errored stream with a busy button", async () => {
    const api = makeApi();
    let resolveRetry: ((job: { jobId: number }) => void) | undefined;
    const pending = new Promise<{ jobId: number }>((resolve) => {
      resolveRetry = resolve;
    });
    api.retryStream.mockReturnValue(pending);
    renderLanes(
      api,
      gatesOf({ agw: { state: "errors", errors: 2, pendingFiles: 2 } }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(api.retryStream).toHaveBeenCalledWith("s1", "agw");
    const busy = screen.getByRole("button", { name: "Retrying…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      resolveRetry?.({ jobId: 3 });
      await pending;
    });
    expect(
      screen.getByRole("button", { name: "Retry" }).getAttribute("aria-busy"),
    ).toBeNull();
  });

  it("sends one retry on a double click and keeps focus", async () => {
    const api = makeApi();
    let resolveRetry: ((job: { jobId: number }) => void) | undefined;
    const pending = new Promise<{ jobId: number }>((resolve) => {
      resolveRetry = resolve;
    });
    api.retryStream.mockReturnValue(pending);
    renderLanes(
      api,
      gatesOf({ agw: { state: "errors", errors: 2, pendingFiles: 2 } }),
    );
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    fireEvent.click(screen.getByRole("button", { name: "Retrying…" }));
    expect(api.retryStream).toHaveBeenCalledTimes(1);
    expect(
      screen
        .getByRole("button", { name: "Retrying…" })
        .hasAttribute("disabled"),
    ).toBe(false);
    expect(document.activeElement?.tagName).toBe("BUTTON");
    await act(async () => {
      resolveRetry?.({ jobId: 3 });
      await pending;
    });
  });

  it("keeps the button and alerts when retry fails", async () => {
    const api = makeApi();
    api.retryStream.mockRejectedValue(new Error("slot busy"));
    renderLanes(
      api,
      gatesOf({ agw: { state: "errors", errors: 1, pendingFiles: 1 } }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Retry failed: slot busy");
    expect(alert.textContent).toContain("The gate is unchanged.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
  });

  it("hides retry while the scan runs and for awaiting or retrying lanes", () => {
    renderLanes(
      makeApi(),
      gatesOf({ agw: { state: "errors", errors: 1, pendingFiles: 1 } }),
      "running",
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    renderLanes(
      makeApi(),
      gatesOf({
        pi: { state: "awaiting-finish", errors: 0, pendingFiles: 3 },
      }),
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows no retry button while a retry lane still holds errors", () => {
    renderLanes(
      makeApi(),
      gatesOf({
        oss: { state: "retrying", errors: 1, pendingFiles: 1, attempt: 1 },
      }),
    );
    expect(screen.getByText(/oss · retrying 1/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});

describe("GateLanes skip", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("skips a running stream without an undo offer", async () => {
    const api = makeApi();
    renderLanes(
      api,
      gatesOf({ pi: { state: "running", errors: 0, pendingFiles: 5 } }),
      "running",
    );
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(api.skipStream).toHaveBeenCalledWith("s1", "pi");
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(api.retryStream).not.toHaveBeenCalled();
  });

  it("sends one skip on a double click", async () => {
    const api = makeApi();
    let resolveSkip: ((result: { skipped: string }) => void) | undefined;
    const pending = new Promise<{ skipped: string }>((resolve) => {
      resolveSkip = resolve;
    });
    api.skipStream.mockReturnValue(pending);
    renderLanes(
      api,
      gatesOf({ pi: { state: "running", errors: 0, pendingFiles: 5 } }),
      "running",
    );
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    fireEvent.click(screen.getByRole("button", { name: "Skipping…" }));
    expect(api.skipStream).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveSkip?.({ skipped: "pi" });
      await pending;
    });
  });

  it("shows a skipped lane with no retry or skip buttons", () => {
    renderLanes(
      makeApi(),
      gatesOf({ pi: { state: "skipped", errors: 0, pendingFiles: 5 } }),
      "running",
    );
    expect(screen.getByText(/pi · skipped/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("renders no button paragraph for a skipped lane", () => {
    const { container } = renderLanes(
      makeApi(),
      gatesOf({ pi: { state: "skipped", errors: 0, pendingFiles: 5 } }),
      "running",
    );
    expect(screen.getByText(/pi · skipped/)).toBeDefined();
    expect(container.querySelector("p.flex")).toBeNull();
  });

  it("shows no skip button once the scan is over", () => {
    renderLanes(
      makeApi(),
      gatesOf({ pi: { state: "running", errors: 0, pendingFiles: 5 } }),
    );
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
  });

  it("hides skip when the running scan lost its lease", () => {
    renderLanes(
      makeApi(),
      gatesOf({ pi: { state: "running", errors: 0, pendingFiles: 5 } }),
      "running",
      true,
    );
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
  });
});

describe("GateLanes finish skipped", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("finishes every skipped stream from the scan level", async () => {
    const api = makeApi();
    renderLanes(
      api,
      gatesOf({ pi: { state: "awaiting-finish", errors: 0, pendingFiles: 3 } }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" }),
    );
    expect(api.finishSkipped).toHaveBeenCalledWith("s1");
    await act(async () => {
      await Promise.resolve();
    });
  });

  it("sends one finish on a double click", async () => {
    const api = makeApi();
    let resolveFinish: ((job: { jobId: number }) => void) | undefined;
    const pending = new Promise<{ jobId: number }>((resolve) => {
      resolveFinish = resolve;
    });
    api.finishSkipped.mockReturnValue(pending);
    renderLanes(
      api,
      gatesOf({ pi: { state: "awaiting-finish", errors: 0, pendingFiles: 3 } }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Finishing…" }));
    expect(api.finishSkipped).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveFinish?.({ jobId: 5 });
      await pending;
    });
  });

  it("alerts when finish fails and keeps the button", async () => {
    const api = makeApi();
    api.finishSkipped.mockRejectedValue(new Error("slot busy"));
    renderLanes(
      api,
      gatesOf({ pi: { state: "awaiting-finish", errors: 0, pendingFiles: 3 } }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Finish failed: slot busy");
    expect(
      screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" }),
    ).toBeDefined();
  });
});

describe("GateLanes keyboard", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("exposes every action as a focusable native button", () => {
    const api = makeApi();
    renderLanes(
      api,
      gatesOf({ agw: { state: "errors", errors: 1, pendingFiles: 1 } }),
    );
    for (const button of screen.getAllByRole("button")) {
      expect(button.tagName).toBe("BUTTON");
      expect(button.hasAttribute("disabled")).toBe(false);
    }
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    expect(document.activeElement).toBe(retry);
    fireEvent.click(retry);
    expect(api.retryStream).toHaveBeenCalledWith("s1", "agw");
  });
});

describe("GateLanes live wiring", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows live gates from the progress channel inside RunningPanel", async () => {
    const api = makeApi();
    let handlers: StreamHandlers | null = null;
    const openStream = (_scanId: string, next: StreamHandlers) => {
      handlers = next;
      return () => undefined;
    };
    const scan = makeScanDetail({ id: "s1", status: "running" });
    render(
      <RunningPanel
        scan={scan}
        api={api as unknown as DashboardApi}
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
        done: 1,
        total: 4,
        perStream: {},
        phase: { name: "scan" },
        at: NOW,
        gates: gatesOf({
          agw: { state: "errors", errors: 2, pendingFiles: 2 },
        }),
      });
    });
    expect(await screen.findByText(/agw · 2 errors/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});

describe("RunningPanel terminal lane aging", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(["skipped", "ok", "awaiting-finish"] as const)(
    "does not age a %s gate while another stream runs",
    (state) => {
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
      render(
        <RunningPanel
          scan={scan}
          api={makeApi() as unknown as DashboardApi}
          stopRequest={{
            sent: false,
            error: undefined,
            errorSource: undefined,
            stop: () => undefined,
          }}
          openStream={() => () => undefined}
        />,
      );
      const tools = within(screen.getByRole("region", { name: "tools" }));
      const gates = within(
        screen.getByRole("region", { name: "stream gates" }),
      );
      expect(gates.getByText(/agw ·/).textContent).not.toContain("stalled");
      expect(tools.getByText(/agw ·/).textContent).not.toContain("stalled");
      expect(gates.getByText(/pi ·/).textContent).toContain("stalled");
      expect(gates.getAllByRole("button", { name: "Skip" })).toHaveLength(1);
      expect(screen.getByRole("status").textContent).not.toContain(
        "agw stalled",
      );
    },
  );

  it.each(["errors", "retrying"] as const)(
    "keeps stalled %s tails actionable after their errors were counted",
    (state) => {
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
      render(
        <RunningPanel
          scan={scan}
          api={makeApi() as unknown as DashboardApi}
          stopRequest={{
            sent: false,
            error: undefined,
            errorSource: undefined,
            stop: () => undefined,
          }}
          openStream={() => () => undefined}
        />,
      );
      const tools = within(screen.getByRole("region", { name: "tools" }));
      const gates = within(
        screen.getByRole("region", { name: "stream gates" }),
      );
      expect(tools.getByText(/agw ·/).textContent).toContain("stalled");
      expect(gates.getByText(/agw ·/).textContent).toContain("stalled");
      expect(gates.getByRole("button", { name: "Skip" })).toBeDefined();
    },
  );
});

describe("RunningPanel active job lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  it.each(["completed", "stopped-deadline"] as const)(
    "ages the active job on a saved %s scan until its done event",
    async (status) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
      let handlers: StreamHandlers | undefined;
      const scan = makeScanDetail({
        status,
        startedAt: NOW - 240_000,
        streams: ["agw"],
        request: { streams: ["agw"] },
        activeJob: {
          done: 1,
          total: 4,
          files: 4,
          at: NOW,
          phase: { name: "scan" },
          perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
          streamActivity: { agw: NOW - 240_000 },
          gates: { agw: { state: "running", errors: 0, pendingFiles: 3 } },
        },
      });
      render(
        <RunningPanel
          scan={scan}
          api={makeApi() as unknown as DashboardApi}
          stopRequest={{
            sent: false,
            error: undefined,
            errorSource: undefined,
            stop: () => undefined,
          }}
          openStream={(_id, next) => {
            handlers = next;
            return () => undefined;
          }}
        />,
      );
      await waitFor(() => expect(handlers).toBeDefined());
      const tools = within(screen.getByRole("region", { name: "tools" }));
      const gates = within(
        screen.getByRole("region", { name: "stream gates" }),
      );
      expect(tools.getByText(/agw ·/).textContent).toContain("stalled");
      expect(gates.getByText(/agw ·/).textContent).toContain("stalled");
      expect(gates.getByRole("button", { name: "Skip" })).toBeDefined();
      act(() => {
        handlers?.onDone({ status: "stopped-manual", at: NOW });
      });
      expect(tools.getByText(/agw ·/).textContent).toContain("stopped short");
      expect(gates.queryByRole("button", { name: "Skip" })).toBeNull();
    },
  );
});

describe("RunningPanel active job baseline", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("ages an observed job without inheriting the saved scan or resetting on progress", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    let handlers: StreamHandlers | undefined;
    const activeJob = {
      done: 0,
      total: 4,
      files: 4,
      at: NOW,
      phase: { name: "scan" },
      perStream: { agw: { checked: 0, skipped: 0, errors: 0 } },
      gates: { agw: { state: "running", errors: 0, pendingFiles: 4 } },
    } as const;
    const scan = makeScanDetail({
      status: "completed",
      startedAt: NOW - 600_000,
      streams: ["agw"],
      request: { streams: ["agw"] },
      activeJob,
    });
    const props = {
      scan,
      api: makeApi() as unknown as DashboardApi,
      stopRequest: {
        sent: false,
        error: undefined,
        errorSource: undefined,
        stop: () => undefined,
      },
      openStream: (_id: string, next: StreamHandlers) => {
        handlers = next;
        return () => undefined;
      },
    };
    const view = render(<RunningPanel {...props} pendingJobId={7} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const tools = within(screen.getByRole("region", { name: "tools" }));
    expect(tools.getByText(/agw ·/).textContent).not.toContain("stalled");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000);
    });
    act(() => {
      handlers?.onProgress({ ...activeJob, at: Date.now() });
    });
    view.rerender(
      <RunningPanel
        {...props}
        scan={{ ...scan, activeJob: { ...activeJob, at: Date.now() } }}
        pendingJobId={7}
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(tools.getByText(/agw ·/).textContent).toContain("stalled");
    view.rerender(<RunningPanel {...props} pendingJobId={8} />);
    expect(tools.getByText(/agw ·/).textContent).not.toContain("stalled");
  });
});
