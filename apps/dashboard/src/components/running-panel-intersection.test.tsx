import { render, screen, waitFor } from "@testing-library/react";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { StreamHandlers } from "../hooks/use-scan-progress.js";
import { makeScanDetail } from "../test-utils/fixtures.js";
import { RunningPanel } from "./running-panel.js";

const api = { scan: vi.fn(), stopScan: vi.fn() } as unknown as DashboardApi;
const stopRequest = {
  sent: false,
  error: undefined,
  errorSource: undefined,
  stop: () => undefined,
};

describe("RunningPanel checked-by-all caption", () => {
  it("uses snapshot and live exact counts, then exposes a legacy live count as unavailable", async () => {
    let handlers: StreamHandlers | undefined;
    const coverage = {
      agw: { checked: 1, skipped: 0, errors: 0 },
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
    render(
      <RunningPanel
        scan={scan}
        api={api}
        stopRequest={stopRequest}
        openStream={(_id, next) => {
          handlers = next;
          return () => undefined;
        }}
      />,
    );
    expect(
      screen.getByText(/checked by all 0 \(unique files\)/u),
    ).toBeDefined();
    await waitFor(() => expect(handlers).toBeDefined());
    const progress = {
      done: 1,
      total: 2,
      perStream: coverage,
      phase: { name: "scan" },
      at: Date.now(),
      checkedByAll: 1,
    };
    act(() => handlers?.onProgress(progress));
    expect(
      screen.getByText(/checked by all 1 \(unique files\)/u),
    ).toBeDefined();
    const legacy = {
      done: progress.done,
      total: progress.total,
      perStream: coverage,
      phase: progress.phase,
      at: progress.at,
    };
    act(() => handlers?.onProgress(legacy));
    expect(screen.getByText(/checked by all unavailable/u)).toBeDefined();
  });
});
