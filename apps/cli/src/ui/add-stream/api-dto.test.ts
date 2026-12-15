import type { HistoryScanStatus, ScanRequestSnapshot } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import { cleanupFixtures, finding, openStore } from "../../test-utils/ui-api/ui-api.fixture.js";
import { completedGroup, scanInput } from "../../test-utils/ui-api/ui-fixtures.js";
import type { ApiScanRun, ApiScanSummary } from "../cache-warning/dto.js";
import {
  buildScanDetail,
  coverageFromFiles,
  toApiFileRow,
  toApiScanSummary,
  uiReadStoreFrom,
} from "../read/read.js";
import { UiApiError } from "./api.js";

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
    splitStep0010();
  });

  it("toApiScanSummary maps a ScanRecord to the frozen shape", () => {
    splitStep0008();
  });

  it("toApiScanSummary carries per-stream coverage for the history badge", () => {
    splitStep0014();
  });

  it("toApiFileRow flattens the per-stream map to an object", () => {
    splitStep0006();
  });

  it("coverageFromFiles tallies per-stream outcomes in file units", () => {
    const coverage = coverageFromFiles([...splitArray0002()]);
    splitStep0036(coverage);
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
    splitStep0042();
  });

  it("computes coverage from file rows when no summary exists (running scan)", () => {
    splitStep0043();
  });

  it("whitelists request, summary and run detail before building API DTOs", () => {
    const store = openStore();
    const requestSnapshot: ScanRequestSnapshot = {
      ...splitObject0002(),
    };
    store.openScan(scanInput({ streams: ["agw", "oss"], request: requestSnapshot }));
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
    splitStep0044(store);
  });
});

function splitStep0001(dto: ApiScanSummary): void {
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
}

function splitStep0002(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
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
}

function splitStep0003(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  expect(detail.addedStreams).toEqual([{ detectorId: "oss", at: 1500 }]);
  expect(JSON.stringify(detail)).not.toContain("SENSITIVE_");
}

function splitStep0004(store: import("@codescan/history").HistoryStore): void {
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
    { interrupted: false, coverage: { agw: { checked: 0, skipped: 0, errors: 26 } } },
  );
  expect(dto.coverage).toEqual({
    agw: { checked: 0, skipped: 0, errors: 26 },
  });
}

function splitStep0005(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0003(detail);
}

function splitStep0006(): void {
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
}

function splitStep0007(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0005(detail);
}

function splitStep0008(): void {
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
  splitStep0001(dto);
}

function splitStep0009(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0007(detail);
}

function splitStep0010(): void {
  const run: ApiScanRun = {
    runId: 7,
    kind: "stream",
    status: "stopped-deadline",
    startedAt: 1000,
    finishedAt: 2000,
  };
  expect(run.runId).toBe(7);
  expect(assertExact<ApiScanRun["status"], HistoryScanStatus>(run.status)).toBe("stopped-deadline");
}

function splitStep0011(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0009(detail);
}

function splitStep0012(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  expect(coverage).toEqual({
    agw: { checked: 1, skipped: 1, errors: 0 },
    oss: { checked: 1, skipped: 0, errors: 1 },
  });
}

function splitStep0013(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0011(detail);
}

function splitStep0014(): void {
  const store = openStore();
  store.openScan(scanInput({ headSha: "a91c3f", reveal: false }));
  splitStep0004(store);
}

function splitStep0015(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0013(detail);
}

function splitStep0016(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  splitStep0012(coverage);
}

function splitStep0017(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0015(detail);
}

function splitStep0018(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  splitStep0016(coverage);
}

function splitStep0019(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0017(detail);
}

function splitStep0020(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  splitStep0018(coverage);
}

function splitStep0021(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0019(detail);
}

function splitStep0022(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  splitStep0020(coverage);
}

function splitStep0023(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0021(detail);
}

function splitStep0024(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  splitStep0022(coverage);
}

function splitStep0025(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0023(detail);
}

function splitStep0026(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  splitStep0024(coverage);
}

function splitStep0027(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0025(detail);
}

function splitStep0028(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  splitStep0026(coverage);
}

function splitStep0029(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0027(detail);
}

function splitStep0030(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  splitStep0028(coverage);
}

function splitStep0031(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0029(detail);
}

function splitStep0032(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  splitStep0030(coverage);
}

function splitStep0033(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0031(detail);
}

function splitStep0034(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  splitStep0032(coverage);
}

function splitStep0035(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0033(detail);
}

function splitStep0036(
  coverage: Record<string, import("../cache-warning/dto.js").ApiStreamCoverage>,
): void {
  splitStep0034(coverage);
}

function splitStep0037(detail: import("../cache-warning/dto.js").ApiScanDetail): void {
  splitStep0035(detail);
}

type SplitArray0001Type = readonly import("@codescan/history").HistoryFileRow[];
function splitArray0001(): SplitArray0001Type {
  return [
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
  ];
}

type SplitObject0002Type = Pick<
  ScanRequestSnapshot,
  | "v"
  | "streams"
  | "ossTools"
  | "judge"
  | "deadlineAt"
  | "piMaxFiles"
  | "maxFileBytes"
  | "inputHashes"
  | "detectors"
>;
function splitObject0002(): SplitObject0002Type {
  return {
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
}

type SplitArray0002Type = readonly import("@codescan/history").HistoryFileRow[];
function splitArray0002(): SplitArray0002Type {
  return [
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
    ...splitArray0001(),
  ];
}

function splitObject0003() {
  return {
    target: "/SENSITIVE/summary-target",
    usage: { piTokens: { input: 3, output: 4 }, piCalls: 2 },
    diagnostics: [
      {
        path: "/SENSITIVE/diagnostic-path",
        message: "SENSITIVE_SUMMARY_VALUE",
      },
    ],
    privateSummaryField: "SENSITIVE_SUMMARY_EXTRA",
  };
}

type SplitArray0003Type = (
  | {
      runId: number;
      kind: string;
      status: string;
      startedAt: number;
      finishedAt: number;
      detectorId?: never;
      streamKey?: never;
    }
  | {
      runId: number;
      kind: string;
      detectorId: string;
      streamKey: string;
      status: string;
      startedAt: number;
      finishedAt: number;
    }
)[];
function splitArray0003(streamRunId: number): SplitArray0003Type {
  return [
    {
      runId: streamRunId,
      kind: "stream",
      detectorId: "oss",
      streamKey: "oss:fio",
      status: "completed",
      startedAt: 1500,
      finishedAt: 2500,
    },
  ];
}

type SplitArray0004Type = (
  | {
      runId: number;
      kind: string;
      status: string;
      startedAt: number;
      finishedAt: number;
      detectorId?: never;
      streamKey?: never;
    }
  | {
      runId: number;
      kind: string;
      detectorId: string;
      streamKey: string;
      status: string;
      startedAt: number;
      finishedAt: number;
    }
)[];
function splitArray0004(streamRunId: number): SplitArray0004Type {
  return [
    {
      runId: 1,
      kind: "scan",
      status: "completed",
      startedAt: 1000,
      finishedAt: 2000,
    },
    ...splitArray0003(streamRunId),
  ];
}

function splitStep0038(
  detail: import("../cache-warning/dto.js").ApiScanDetail,
  streamRunId: number,
): void {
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
  expect(detail.runs).toEqual([...splitArray0004(streamRunId)]);
  splitStep0037(detail);
}

function splitStep0039(store: import("@codescan/history").HistoryStore, streamRunId: number): void {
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
  splitStep0038(detail, streamRunId);
}

function splitStep0040(store: import("@codescan/history").HistoryStore): void {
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
  splitStep0039(store, streamRunId);
}

function splitStep0041(store: import("@codescan/history").HistoryStore): void {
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
  splitStep0002(detail);
}

function splitStep0042(): void {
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
  splitStep0041(store);
}

function splitStep0043(): void {
  const store = openStore();
  store.openScan(scanInput());
  store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));
  const reader = uiReadStoreFrom(store);
  const detail = buildScanDetail(reader, undefined, requireValue(reader.getScan("scan-1")));
  expect(detail.status).toBe("running");
  expect(detail.coverage).toEqual({
    agw: { checked: 1, skipped: 0, errors: 0 },
  });
}

function splitStep0044(store: import("@codescan/history").HistoryStore): void {
  store.finishScan(
    "scan-1",
    "completed",
    {
      ...splitObject0003(),
    },
    2000,
  );
  splitStep0040(store);
}
