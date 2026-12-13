import type { HistoryScanStatus, ScanRequestSnapshot } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import {
  cleanupFixtures,
  finding,
  openStore,
} from "../test-utils/ui-api.fixture.js";
import { completedGroup, scanInput } from "../test-utils/ui-fixtures.js";
import { UiApiError } from "./api.js";
import type { ApiScanRun, ApiScanSummary } from "./dto.js";
import {
  buildScanDetail,
  coverageFromFiles,
  toApiFileRow,
  toApiScanSummary,
  uiReadStoreFrom,
} from "./read.js";

const requireValue = <T>(value: T | undefined): T => {
  if (value === undefined) {
    throw new Error("expected a value");
  }
  return value;
};

type IsExact<Actual, Expected> = [Actual] extends [Expected]
  ? [Expected] extends [Actual]
    ? true
    : false
  : false;

const assertExact = <Actual, Expected>(
  value: Actual & (IsExact<Actual, Expected> extends true ? unknown : never),
): Actual => value;

afterEach(cleanupFixtures);

describe("DTO mappers", () => {
  it("uses numeric run row ids and exact persisted scan statuses", () => {
    const run: ApiScanRun = {
      runId: 7,
      kind: "stream",
      status: "stopped-deadline",
      startedAt: 1000,
      finishedAt: 2000,
    };
    expect(run.runId).toBe(7);
    expect(
      assertExact<ApiScanRun["status"], HistoryScanStatus>(run.status),
    ).toBe("stopped-deadline");
  });

  it("toApiScanSummary maps a ScanRecord to the frozen shape", () => {
    const store = openStore();
    store.openScan(scanInput({ headSha: "a91c3f", reveal: false }));
    store.finishScan("scan-1", "stopped-deadline", null, 5000);
    const record = store.getScan("scan-1");
    expect(record).toBeDefined();
    const dto = toApiScanSummary(requireValue(record), {
      findings: 7,
      flagged: 2,
      files: 40,
      bySeverity: { high: 1, medium: 2, low: 4 },
    });
    expect(dto).toEqual<ApiScanSummary>({
      id: "scan-1",
      targetDir: "/repos/erp-monolith",
      repoName: "erp-monolith",
      head: "a91c3f",
      startedAt: 1000,
      finishedAt: 5000,
      status: "stopped-deadline",
      stopReason: "deadline",
      streams: ["agw"],
      progress: { done: 0, total: 3 },
      counts: {
        findings: 7,
        flagged: 2,
        files: 40,
        bySeverity: { high: 1, medium: 2, low: 4 },
      },
    });
  });

  it("toApiScanSummary carries per-stream coverage for the history badge", () => {
    const store = openStore();
    store.openScan(scanInput({ headSha: "a91c3f", reveal: false }));
    store.finishScan("scan-1", "completed", null, 5000);
    const record = store.getScan("scan-1");
    expect(record).toBeDefined();
    const dto = toApiScanSummary(
      requireValue(record),
      {
        findings: 0,
        flagged: 0,
        files: 26,
        bySeverity: { high: 0, medium: 0, low: 0 },
      },
      false,
      { agw: { checked: 0, skipped: 0, errors: 26 } },
    );
    expect(dto.coverage).toEqual({
      agw: { checked: 0, skipped: 0, errors: 26 },
    });
  });

  it("toApiFileRow flattens the per-stream map to an object", () => {
    const row = toApiFileRow({
      path: "src/a.ts",
      sha256: "ab",
      verdict: "skipped",
      skipReason: "size",
      errorCode: undefined,
      streams: new Map([
        ["agw", "skipped"],
        ["oss", "checked"],
      ]),
    });
    expect(row.streams).toEqual({ agw: "skipped", oss: "checked" });
    expect(row.skipReason).toBe("size");
  });

  it("coverageFromFiles tallies per-stream outcomes in file units", () => {
    const coverage = coverageFromFiles([
      {
        path: "a",
        sha256: "",
        verdict: "clean",
        skipReason: undefined,
        errorCode: undefined,
        streams: new Map([
          ["agw", "checked"],
          ["oss", "error"],
        ]),
      },
      {
        path: "b",
        sha256: "",
        verdict: "skipped",
        skipReason: "detector-skip",
        errorCode: undefined,
        streams: new Map([
          ["agw", "skipped"],
          ["oss", "checked"],
        ]),
      },
    ]);
    expect(coverage).toEqual({
      agw: { checked: 1, skipped: 1, errors: 0 },
      oss: { checked: 1, skipped: 0, errors: 1 },
    });
  });
});

describe("UiApiError status mapping", () => {
  it("maps frozen error codes to statuses", () => {
    expect(new UiApiError("not-found", "test").status).toBe(404);
    expect(new UiApiError("scan-already-running", "test").status).toBe(409);
    expect(new UiApiError("head-drift", "test").status).toBe(409);
    expect(new UiApiError("invalid-request", "test").status).toBe(422);
    expect(new UiApiError("run-manager-unavailable", "test").status).toBe(503);
    expect(new UiApiError("something-unknown", "test").status).toBe(500);
  });
});

describe("buildScanDetail", () => {
  it("enriches a finished scan from summary_json (coverage/usage/counts)", () => {
    const store = openStore();
    store.openScan(scanInput({ headSha: "abc" }));
    store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));
    store.finishScan(
      "scan-1",
      "completed",
      {
        counts: { files: 9, findings: 4, byVerdict: { flagged: 2 } },
        coverage: { agw: { checked: 8, skipped: 1, errors: 0 } },
        usage: { piTokens: { input: 3, output: 4 }, piCalls: 1 },
      },
      2000,
    );
    const reader = uiReadStoreFrom(store);
    const record = reader.getScan("scan-1");
    expect(record).toBeDefined();
    const detail = buildScanDetail(reader, undefined, requireValue(record));
    expect(detail.coverage).toEqual({
      agw: { checked: 1, skipped: 0, errors: 0 },
    });
    expect(detail.usage).toEqual({
      piTokens: { input: 3, output: 4 },
      piCalls: 1,
      piAttempts: 1,
    });
    expect(detail.counts).toMatchObject({ findings: 1, flagged: 1, files: 1 });
    expect(detail.runs).toEqual([
      {
        runId: 1,
        kind: "scan",
        status: "completed",
        startedAt: 1000,
        finishedAt: 2000,
      },
    ]);
    expect(detail.addedStreams).toEqual([]);
    expect(detail.activeJob).toBeNull();
    expect(detail.staleFindings).toBe(0);
    expect(detail.request).toBeNull();
  });

  it("computes coverage from file rows when no summary exists (running scan)", () => {
    const store = openStore();
    store.openScan(scanInput());
    store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));
    const reader = uiReadStoreFrom(store);
    const detail = buildScanDetail(
      reader,
      undefined,
      requireValue(reader.getScan("scan-1")),
    );
    expect(detail.status).toBe("running");
    expect(detail.coverage).toEqual({
      agw: { checked: 1, skipped: 0, errors: 0 },
    });
  });

  it("whitelists request, summary and run detail before building API DTOs", () => {
    const store = openStore();
    const requestSnapshot: ScanRequestSnapshot = {
      v: 1,
      streams: ["agw", "oss"],
      ossTools: ["fio"],
      judge: "jev",
      deadlineAt: "2026-09-24T08:00:00.000Z",
      piMaxFiles: 7,
      maxFileBytes: 4096,
      inputHashes: {
        internalDomains: "SENSITIVE_DOMAIN_HASH",
        roster: "SENSITIVE_ROSTER_HASH",
        customSpecs: "SENSITIVE_SPEC_HASH",
      },
      detectors: ["agw@1.0.0", "oss@0.1.0+gl:0123456789abcdef"],
    };
    store.openScan(
      scanInput({ streams: ["agw", "oss"], request: requestSnapshot }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [finding()],
        perStream: [
          ["agw", "checked"],
          ["oss", "skipped"],
        ],
      }),
    );
    store.finishScan(
      "scan-1",
      "completed",
      {
        target: "/SENSITIVE/summary-target",
        usage: { piTokens: { input: 3, output: 4 }, piCalls: 2 },
        diagnostics: [
          {
            path: "/SENSITIVE/diagnostic-path",
            message: "SENSITIVE_SUMMARY_VALUE",
          },
        ],
        privateSummaryField: "SENSITIVE_SUMMARY_EXTRA",
      },
      2000,
    );
    const streamRunId = store.openStreamRun(
      "scan-1",
      "oss:fio",
      "SENSITIVE_DETECTOR_FINGERPRINT",
      "SENSITIVE_INPUT_FINGERPRINT",
      { startedAt: 1500, detail: { secret: "SENSITIVE_RUN_VALUE" } },
    );
    store.finishScanRun(streamRunId, {
      status: "completed",
      finishedAt: 2500,
      markStream: "oss",
      detail: { secret: "SENSITIVE_RUN_VALUE" },
    });

    const reader = uiReadStoreFrom(store);
    const record = requireValue(reader.getScan("scan-1"));
    const detail = buildScanDetail(reader, undefined, record);

    expect(detail.request).toEqual({
      streams: ["agw", "oss"],
      ossTools: ["fio"],
      judge: "jev",
      deadlineAt: "2026-09-24T08:00:00.000Z",
      detectors: ["agw@1.0.0", "oss@0.1.0+gl:0123456789abcdef"],
    });
    expect(detail.counts).toMatchObject({ findings: 1, flagged: 1, files: 1 });
    expect(detail.coverage).toEqual({
      agw: { checked: 1, skipped: 0, errors: 0 },
      oss: { checked: 0, skipped: 1, errors: 0 },
    });
    expect(detail.usage).toEqual({
      piTokens: { input: 3, output: 4 },
      piCalls: 2,
      piAttempts: 2,
    });
    expect(detail.runs).toEqual([
      {
        runId: 1,
        kind: "scan",
        status: "completed",
        startedAt: 1000,
        finishedAt: 2000,
      },
      {
        runId: streamRunId,
        kind: "stream",
        detectorId: "oss",
        streamKey: "oss:fio",
        status: "completed",
        startedAt: 1500,
        finishedAt: 2500,
      },
    ]);
    expect(detail.addedStreams).toEqual([{ detectorId: "oss", at: 1500 }]);
    expect(JSON.stringify(detail)).not.toContain("SENSITIVE_");
  });
});
