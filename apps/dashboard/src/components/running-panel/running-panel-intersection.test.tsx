import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { StreamHandlers } from "../../hooks/scan-detail/use-scan-progress.js";
import { makeScanDetail } from "../../test-utils/fixtures.js";
import { RunningPanel } from "./running-panel.js";

const coverage = {
  agw: { checked: 1, skipped: 0, errors: 1 },
  oss: { checked: 1, skipped: 0, errors: 0 },
};

const scan = {
  ...makeScanDetail({
    status: "running",
    streams: ["agw", "oss"],
    request: { streams: ["agw", "oss"] },
    coverage,
  }),
  checkedByAll: 0,
};

const progress = {
  done: 1,
  total: 2,
  perStream: coverage,
  phase: { name: "scan" },
  at: Date.now(),
  checkedByAll: 1,
};

const legacy = {
  done: progress.done,
  total: progress.total,
  perStream: coverage,
  phase: progress.phase,
  at: progress.at,
};

const testCase1 = async (): Promise<void> => {
  const handlers = Promise.withResolvers<StreamHandlers>();
  render(
    <RunningPanel
      scan={scan}
      api={api}
      stopRequest={stopRequest}
      openStream={(_id, next) => {
        handlers.resolve(next);
        return () => undefined;
      }}
    />,
  );
  expect(screen.getByText(/checked by all 0 \(unique files\)/u)).toBeDefined();
  expect(screen.getByText(/!1 error ·/u)).toBeDefined();
  const next = await waitFor(() => handlers.promise);
  act(() => {
    next.onProgress(progress);
  });
  expect(screen.getByText(/checked by all 1 \(unique file\)/u)).toBeDefined();
  act(() => {
    next.onProgress(legacy);
  });
  expect(screen.getByText(/checked by all unavailable/u)).toBeDefined();
};

const api = { scan: vi.fn(), stopScan: vi.fn() } as unknown as DashboardApi;
const stopRequest = {
  sent: false,
  error: undefined,
  errorSource: undefined,
  stop: () => undefined,
};

describe("RunningPanel checked-by-all caption", () => {
  it(
    "uses snapshot and live exact counts, then exposes a legacy live count as unavailable",
    testCase1,
  );
});

it("keeps the stored error count while a retry is in flight", async () => {
  const handlers = Promise.withResolvers<StreamHandlers>();
  render(
    <RunningPanel
      scan={scan}
      api={api}
      stopRequest={stopRequest}
      openStream={(_id, next) => {
        handlers.resolve(next);
        return () => undefined;
      }}
    />,
  );
  const next = await waitFor(() => handlers.promise);
  act(() => {
    next.onProgress({
      ...progress,
      perStream: { agw: { checked: 0, errors: 0, skipped: 0 } },
      gates: { agw: { state: "running", pendingFiles: 1, errors: 1, activeRetry: true } },
    });
  });
  expect(screen.getByText(/!1 error ·/u)).toBeDefined();
});
