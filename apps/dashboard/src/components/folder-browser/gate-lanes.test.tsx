import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import type { GateDto } from "../../api/types.js";
import type { StreamHandlers } from "../../hooks/use-scan-detail/use-scan-progress.js";
import { makeScanDetail } from "../../test-utils/fixtures.js";
import { RunningPanel } from "../queue-section/running-panel.js";
import type { GateApi } from "./gate-lanes.fixture.js";
import { makeApi, NOW } from "./gate-lanes.fixture.js";
import { GateLanes } from "./gate-lanes.js";

const gatesOf = (lanes: Readonly<Record<string, GateDto>>): Readonly<Record<string, GateDto>> =>
  lanes;

const stopRequest = {
  sent: false,
  error: undefined,
  errorSource: undefined,
  stop: () => undefined,
};

interface LaneOptions {
  readonly status?: "running" | "completed";
  readonly interrupted?: boolean;
}

const renderLanes = (
  api: GateApi,
  gates: Readonly<Record<string, GateDto>>,
  options: LaneOptions = {},
) =>
  render(
    <GateLanes
      scanId="s1"
      status={options.status ?? "completed"}
      gates={gates}
      selected={["agw", "pi", "oss"]}
      streamActivity={{ pi: NOW - 1000 }}
      now={NOW}
      sinceAt={NOW - 10_000}
      api={api}
      interrupted={options.interrupted ?? false}
    />,
  );

const testCase1 = (): void => {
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
};

const testCase2 = (): void => {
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
  expect(screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" })).toBeDefined();
};

const testCase3 = (): void => {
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
};

const testCase4 = async (): Promise<void> => {
  const api = makeApi();
  const pending = Promise.withResolvers<{ jobId: number }>();
  api.retryStream.mockReturnValue(pending.promise);
  renderLanes(api, gatesOf({ agw: { state: "errors", errors: 2, pendingFiles: 2 } }));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(api.retryStream).toHaveBeenCalledWith("s1", "agw");
  const busy = screen.getByRole("button", { name: "Retrying…" });
  expect(busy.getAttribute("aria-busy")).toBe("true");
  await act(async () => {
    pending.resolve({ jobId: 3 });
    await pending.promise;
  });
  expect(screen.getByRole("button", { name: "Retry" }).getAttribute("aria-busy")).toBeNull();
};

const testCase5 = async (): Promise<void> => {
  const api = makeApi();
  const pending = Promise.withResolvers<{ jobId: number }>();
  api.retryStream.mockReturnValue(pending.promise);
  renderLanes(api, gatesOf({ agw: { state: "errors", errors: 2, pendingFiles: 2 } }));
  const retry = screen.getByRole("button", { name: "Retry" });
  retry.focus();
  fireEvent.click(retry);
  fireEvent.click(screen.getByRole("button", { name: "Retrying…" }));
  expect(api.retryStream).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Retrying…" }).hasAttribute("disabled")).toBe(false);
  expect(document.activeElement?.tagName).toBe("BUTTON");
  await act(async () => {
    pending.resolve({ jobId: 3 });
    await pending.promise;
  });
};

const testCase6 = async (): Promise<void> => {
  const api = makeApi();
  api.retryStream.mockRejectedValue(new Error("slot busy"));
  renderLanes(api, gatesOf({ agw: { state: "errors", errors: 1, pendingFiles: 1 } }));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Retry failed: slot busy");
  expect(alert.textContent).toContain("The gate is unchanged.");
  expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
};

const testCase7 = (): void => {
  renderLanes(makeApi(), gatesOf({ agw: { state: "errors", errors: 1, pendingFiles: 1 } }), {
    status: "running",
  });
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  renderLanes(
    makeApi(),
    gatesOf({
      pi: { state: "awaiting-finish", errors: 0, pendingFiles: 3 },
    }),
  );
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
};

const testCase8 = (): void => {
  renderLanes(
    makeApi(),
    gatesOf({
      oss: { state: "retrying", errors: 1, pendingFiles: 1, attempt: 1 },
    }),
  );
  expect(screen.getByText(/oss · retrying 1/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
};

const testCase9 = async (): Promise<void> => {
  const api = makeApi();
  renderLanes(api, gatesOf({ pi: { state: "running", errors: 0, pendingFiles: 5 } }), {
    status: "running",
  });
  fireEvent.click(screen.getByRole("button", { name: "Skip" }));
  expect(api.skipStream).toHaveBeenCalledWith("s1", "pi");
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(api.retryStream).not.toHaveBeenCalled();
};

const testCase10 = async (): Promise<void> => {
  const api = makeApi();
  const pending = Promise.withResolvers<{ skipped: string }>();
  api.skipStream.mockReturnValue(pending.promise);
  renderLanes(api, gatesOf({ pi: { state: "running", errors: 0, pendingFiles: 5 } }), {
    status: "running",
  });
  fireEvent.click(screen.getByRole("button", { name: "Skip" }));
  fireEvent.click(screen.getByRole("button", { name: "Skipping…" }));
  expect(api.skipStream).toHaveBeenCalledTimes(1);
  await act(async () => {
    pending.resolve({ skipped: "pi" });
    await pending.promise;
  });
};

const testCase11 = (): void => {
  renderLanes(makeApi(), gatesOf({ pi: { state: "skipped", errors: 0, pendingFiles: 5 } }), {
    status: "running",
  });
  expect(screen.getByText(/pi · skipped/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
};

const testCase12 = (): void => {
  const { container } = renderLanes(
    makeApi(),
    gatesOf({ pi: { state: "skipped", errors: 0, pendingFiles: 5 } }),
    { status: "running" },
  );
  expect(screen.getByText(/pi · skipped/)).toBeDefined();
  expect(container.querySelector("p.flex")).toBeNull();
};

const testCase13 = (): void => {
  renderLanes(makeApi(), gatesOf({ pi: { state: "running", errors: 0, pendingFiles: 5 } }));
  expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
};

const testCase14 = (): void => {
  renderLanes(makeApi(), gatesOf({ pi: { state: "running", errors: 0, pendingFiles: 5 } }), {
    status: "running",
    interrupted: true,
  });
  expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
};

const testCase15 = async (): Promise<void> => {
  const api = makeApi();
  renderLanes(api, gatesOf({ pi: { state: "awaiting-finish", errors: 0, pendingFiles: 3 } }));
  fireEvent.click(screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" }));
  expect(api.finishSkipped).toHaveBeenCalledWith("s1");
  await act(async () => {
    await Promise.resolve();
  });
};

const testCase16 = async (): Promise<void> => {
  const api = makeApi();
  const pending = Promise.withResolvers<{ jobId: number }>();
  api.finishSkipped.mockReturnValue(pending.promise);
  renderLanes(api, gatesOf({ pi: { state: "awaiting-finish", errors: 0, pendingFiles: 3 } }));
  fireEvent.click(screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" }));
  fireEvent.click(screen.getByRole("button", { name: "Finishing…" }));
  expect(api.finishSkipped).toHaveBeenCalledTimes(1);
  await act(async () => {
    pending.resolve({ jobId: 5 });
    await pending.promise;
  });
};

const testCase17 = async (): Promise<void> => {
  const api = makeApi();
  api.finishSkipped.mockRejectedValue(new Error("slot busy"));
  renderLanes(api, gatesOf({ pi: { state: "awaiting-finish", errors: 0, pendingFiles: 3 } }));
  fireEvent.click(screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Finish failed: slot busy");
  expect(screen.getByRole("button", { name: "Finish skipped (pi: 3 files)" })).toBeDefined();
};

const testCase18 = (): void => {
  const api = makeApi();
  renderLanes(api, gatesOf({ agw: { state: "errors", errors: 1, pendingFiles: 1 } }));
  screen.getAllByRole("button").forEach((button) => {
    expect(button.tagName).toBe("BUTTON");
    expect(button.hasAttribute("disabled")).toBe(false);
  });
  const retry = screen.getByRole("button", { name: "Retry" });
  retry.focus();
  expect(document.activeElement).toBe(retry);
  fireEvent.click(retry);
  expect(api.retryStream).toHaveBeenCalledWith("s1", "agw");
};

const testCase19 = async (): Promise<void> => {
  const api = makeApi();
  const handlers = Promise.withResolvers<StreamHandlers>();
  const openStream = (_scanId: string, next: StreamHandlers) => {
    handlers.resolve(next);
    return () => undefined;
  };
  render(
    <RunningPanel
      scan={makeScanDetail({ id: "s1", status: "running" })}
      api={api as unknown as DashboardApi}
      stopRequest={stopRequest}
      openStream={openStream}
    />,
  );
  const next = await waitFor(() => handlers.promise);
  act(() => {
    next.onProgress({
      done: 1,
      total: 4,
      perStream: {},
      phase: { name: "scan" },
      at: NOW,
      gates: { agw: { state: "errors", errors: 2, pendingFiles: 2 } },
    });
  });
  expect(await screen.findByText(/agw · 2 errors/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
};

describe("GateLanes rows", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("words every gate state with glyph and plain error phrase", testCase1);

  it("reads skipped, awaiting and retrying lanes", testCase2);

  it("renders nothing without gates from an older server", testCase3);
});

describe("GateLanes retry", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("retries the errored stream with a busy button", testCase4);

  it("sends one retry on a double click and keeps focus", testCase5);

  it("keeps the button and alerts when retry fails", testCase6);

  it("hides retry while the scan runs and for awaiting or retrying lanes", testCase7);

  it("shows no retry button while a retry lane still holds errors", testCase8);
});

describe("GateLanes skip", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("skips a running stream without an undo offer", testCase9);

  it("sends one skip on a double click", testCase10);

  it("shows a skipped lane with no retry or skip buttons", testCase11);

  it("renders no button paragraph for a skipped lane", testCase12);

  it("shows no skip button once the scan is over", testCase13);

  it("hides skip when the running scan lost its lease", testCase14);
});

describe("GateLanes finish skipped", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("finishes every skipped stream from the scan level", testCase15);

  it("sends one finish on a double click", testCase16);

  it("alerts when finish fails and keeps the button", testCase17);
});

describe("GateLanes keyboard", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("exposes every action as a focusable native button", testCase18);
});

describe("GateLanes live wiring", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows live gates from the progress channel inside RunningPanel", testCase19);
});
