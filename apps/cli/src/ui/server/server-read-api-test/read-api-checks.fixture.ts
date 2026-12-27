import { expect } from "vitest";

import { STREAM_START_DELAY_MS } from "../../../test-utils/scan/test-values.fixture.js";
import type { RawResponse } from "../../../test-utils/ui/ui-server.fixture.js";
import type { ContractScanTimes } from "./read-api-history.fixture.js";

export interface ContractScanDetail {
  readonly status: string;
  readonly stopReason?: string;
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly head?: string;
  readonly counts: { findings: number; flagged: number; files: number };
  readonly coverage: Record<string, unknown>;
  readonly gates: Record<string, unknown>;
  readonly usage: unknown;
  readonly request: unknown;
  readonly addedStreams: readonly { detectorId: string; at: number }[];
  readonly runs: readonly { runId: number; kind: string; status: string }[];
  readonly activeJob: unknown;
  readonly staleFindings: number;
}

export interface ContractScanReportContext {
  readonly finishedAt: number;
  readonly runIds: readonly number[];
  readonly response: RawResponse;
}

export const expectContractScanOutcome = (
  detail: ContractScanDetail,
  times: ContractScanTimes,
): void => {
  expect(detail.status).toBe("stopped-deadline");
  expect(detail.stopReason).toBe("deadline");
  expect(detail.startedAt).toBe(times.startedAt);
  expect(detail.finishedAt).toBe(times.finishedAt);
  expect(detail).not.toHaveProperty("head");
  expect(detail.counts).toMatchObject({ findings: 1, flagged: 1, files: 4 });
  expect(detail.coverage).toMatchObject({
    agw: { checked: 2, skipped: 1, errors: 1 },
    // The symlink and the waiting file are both incomplete. Only the latter is pending.
    oss: { checked: 1, skipped: 2, errors: 1 },
  });
  expect(detail.gates.oss).toMatchObject({ pendingFiles: 1, errors: 1 });
};

export const expectContractScanReport = (
  detail: ContractScanDetail,
  context: ContractScanReportContext,
): void => {
  expect(detail.usage).toEqual({
    piTokens: { input: 3, output: 4 },
    piCalls: 2,
    piAttempts: 2,
  });
  expect(detail.request).toEqual({
    streams: ["agw", "oss"],
    ossTools: ["gitleaks", "fio"],
    judge: "off",
    deadlineAt: "2026-09-23T08:00:00.000Z",
    detectors: ["agw@1.0.0", "oss@0.1.0+gl:0123456789abcdef"],
  });
  expect(detail.runs.map((run) => run.runId)).toEqual(context.runIds);
  expect(detail.runs.map((run) => [run.kind, run.status])).toEqual([
    ["scan", "stopped-deadline"],
    ["stream", "completed"],
  ]);
  expect(detail.addedStreams).toEqual([
    { detectorId: "oss", at: context.finishedAt + STREAM_START_DELAY_MS },
  ]);
  expect(detail.activeJob).toBeNull();
  expect(detail.staleFindings).toBe(0);
  expect(context.response.body).not.toContain("SENSITIVE_");
};
