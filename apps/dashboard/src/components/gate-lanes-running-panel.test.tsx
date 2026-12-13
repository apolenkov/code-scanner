import { render, screen, waitFor, within } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { StreamHandlers } from "../hooks/use-scan-progress.js";
import { makeScanDetail } from "../test-utils/fixtures.js";
import { makeApi, NOW } from "./gate-lanes.fixture.js";
import { RunningPanel } from "./running-panel.js";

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
