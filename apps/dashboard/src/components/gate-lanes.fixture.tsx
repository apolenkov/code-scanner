import { vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";

export type GateApi = Pick<
  DashboardApi,
  "skipStream" | "retryStream" | "finishSkipped"
>;

export const NOW = 1_000_000;

export const makeApi = (): GateApi & {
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
