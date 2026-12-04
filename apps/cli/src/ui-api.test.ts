import type { Finding } from "@codescan/core";
import type {
  HistoryScanStatus,
  HistoryStore,
  ScanRequestSnapshot,
} from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { completedGroup, scanInput } from "./test-utils/ui-fixtures.js";
import {
  parseAddStreamRequest,
  parseExportRequest,
  parseFilesQuery,
  parseFindingsQuery,
  parseScanListQuery,
  parseStartScanRequest,
  UiApiError,
} from "./ui-api.js";
import type { ApiScanRun, ApiScanSummary } from "./ui-dto.js";
import {
  buildScanDetail,
  coverageFromFiles,
  filterApiFiles,
  filterApiFindings,
  toApiFileRow,
  toApiScanSummary,
  uiReadStoreFrom,
} from "./ui-read.js";

const stores: HistoryStore[] = [];
const openStore = (): HistoryStore => {
  const store = openHistory(":memory:");
  stores.push(store);
  return store;
};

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
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
  }
});

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: "0123456789abcdef",
  paths: ["src/hr/payroll.ts"],
  kind: "person-name",
  detectors: ["agw"],
  severity: "high",
  span: { startLine: 12, endLine: 12 },
  excerpt: "Ив**ов А.",
  confidence: "high",
  detectorVersion: "agw@1.0.0",
  ...over,
});

const url = (path: string): URL => new URL(path, "http://localhost");

describe("uiReadStoreFrom — typed HistoryStore adapter", () => {
  it("pages scans newest-first with total", () => {
    const store = openStore();
    store.openScan(scanInput({ id: "s1", startedAt: 1000 }));
    store.openScan(
      scanInput({ id: "s2", targetDir: "/repos/billing", startedAt: 2000 }),
    );
    store.openScan(
      scanInput({ id: "s3", targetDir: "/repos/erp-two", startedAt: 3000 }),
    );
    const reader = uiReadStoreFrom(store);
    const page = reader.listScans({ limit: 2, offset: 0 });
    expect(page.total).toBe(3);
    expect(page.items.map((s) => s.id)).toEqual(["s3", "s2"]);
    expect(
      reader.listScans({ limit: 2, offset: 2 }).items.map((s) => s.id),
    ).toEqual(["s1"]);
  });

  it("filters by repo substring (basename, case-insensitive)", () => {
    const store = openStore();
    store.openScan(scanInput({ id: "s1", targetDir: "/repos/erp-monolith" }));
    store.openScan(scanInput({ id: "s2", targetDir: "/repos/billing" }));
    const reader = uiReadStoreFrom(store);
    const page = reader.listScans({ limit: 50, offset: 0, repo: "ERP" });
    expect(page.total).toBe(1);
    expect(page.items[0]?.id).toBe("s1");
  });

  it("filters by status when given", () => {
    const store = openStore();
    store.openScan(scanInput({ id: "s1" }));
    store.openScan(scanInput({ id: "s2", startedAt: 2000 }));
    store.finishScan("s2", "completed", { counts: { files: 0 } }, 3000);
    const reader = uiReadStoreFrom(store);
    const running = reader.listScans({
      limit: 50,
      offset: 0,
      status: "running",
    });
    expect(running.items.map((s) => s.id)).toEqual(["s1"]);
    expect(running.total).toBe(1);
  });

  it("streams bounded history pages and retains only the requested matches", () => {
    const store = openStore();
    for (const index of Array.from({ length: 205 }, (_, item) => item)) {
      store.openScan(
        scanInput({
          id: `scan-${index}`,
          targetDir: `/repos/${index % 3 === 0 ? "match" : "other"}-${index}`,
          startedAt: 1000 + index,
        }),
      );
    }
    const listScans = vi.spyOn(store, "listScans");
    const page = uiReadStoreFrom(store).listScans({
      limit: 2,
      offset: 1,
      repo: "MATCH",
    });

    expect(page.total).toBe(69);
    expect(page.items.map((scan) => scan.id)).toEqual(["scan-201", "scan-198"]);
    expect(
      listScans.mock.calls.map(([query]) => [query.limit, query.offset]),
    ).toEqual([
      [100, 0],
      [100, 100],
      [100, 200],
    ]);
  });

  it("scanCounts derives counts from stored rows", () => {
    const store = openStore();
    store.openScan(scanInput());
    store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["src/clean.ts"],
        sha256: "b".repeat(64),
        findings: [],
      }),
    );
    const reader = uiReadStoreFrom(store);
    expect(reader.scanCounts("scan-1")).toEqual({
      findings: 1,
      flagged: 1,
      files: 2,
      bySeverity: { high: 1, medium: 0, low: 0 },
    });
  });
});

describe("query validators", () => {
  it("parseScanListQuery: defaults, bounds and status", () => {
    expect(parseScanListQuery(url("/api/scans"))).toEqual({
      limit: 50,
      offset: 0,
    });
    expect(
      parseScanListQuery(
        url("/api/scans?limit=10&offset=5&repo=erp&status=running"),
      ),
    ).toEqual({ limit: 10, offset: 5, repo: "erp", status: "running" });
    expect(() => parseScanListQuery(url("/api/scans?limit=101"))).toThrow(
      UiApiError,
    );
    expect(() => parseScanListQuery(url("/api/scans?limit=0"))).toThrow(
      /limit/,
    );
    expect(() => parseScanListQuery(url("/api/scans?limit=x"))).toThrow(
      /limit/,
    );
    expect(() => parseScanListQuery(url("/api/scans?offset=-1"))).toThrow(
      /offset/,
    );
    expect(parseScanListQuery(url("/api/scans?limit=1&offset=0"))).toEqual({
      limit: 1,
      offset: 0,
    });
    expect(() => parseScanListQuery(url("/api/scans?status=bogus"))).toThrow(
      /status/,
    );
  });

  it("parseFindingsQuery: enum filters, q, paging", () => {
    expect(
      parseFindingsQuery(
        url("/f?kind=person-name&detector=agw&severity=high&q=ivan&limit=5"),
      ),
    ).toEqual({
      kind: "person-name",
      detector: "agw",
      severity: "high",
      q: "ivan",
      limit: 5,
      offset: 0,
    });
    expect(() => parseFindingsQuery(url("/f?kind=bogus"))).toThrow(/kind/);
    expect(() => parseFindingsQuery(url("/f?severity=bogus"))).toThrow(
      /severity/,
    );
    expect(() => parseFindingsQuery(url("/f?limit=99999"))).toThrow(UiApiError);
  });

  it("parseFilesQuery: verdict + directory + paging", () => {
    expect(parseFilesQuery(url("/f?verdict=flagged&directory=src/hr"))).toEqual(
      {
        verdict: "flagged",
        directory: "src/hr",
        limit: expect.any(Number) as number,
        offset: 0,
      },
    );
    expect(() => parseFilesQuery(url("/f?verdict=nope"))).toThrow(/verdict/);
  });
});

describe("body validators", () => {
  it("parseStartScanRequest: minimal and full valid bodies", () => {
    expect(
      parseStartScanRequest({ targetDir: "/repo", streams: ["agw"] }),
    ).toEqual({
      targetDir: "/repo",
      streams: ["agw"],
    });
    expect(
      parseStartScanRequest({
        targetDir: "/repo",
        streams: ["oss", "pi", "agw"],
        ossTools: ["fio"],
        deadlineAt: "2026-09-24T07:00:00.000Z",
        resumeFrom: "scan-9",
        reveal: true,
      }),
    ).toEqual({
      targetDir: "/repo",
      streams: ["oss", "pi", "agw"],
      ossTools: ["fio"],
      deadlineAt: "2026-09-24T07:00:00.000Z",
      resumeFrom: "scan-9",
      reveal: true,
    });
  });

  it.each(["piMode", "piTriageThreshold"])(
    "rejects the removed %s field with a pointer to ADR 0009",
    (key) => {
      expect(() =>
        parseStartScanRequest({
          targetDir: "/repo",
          streams: ["pi"],
          [key]: key === "piMode" ? "triage" : 0.3,
        }),
      ).toThrow(`"${key}" was removed (ADR 0009)`);
    },
  );

  it("rejects the removed laya stream in start and add-stream bodies", () => {
    expect(() =>
      parseStartScanRequest({ targetDir: "/repo", streams: ["pi", "laya"] }),
    ).toThrow('stream "laya" was removed (ADR 0009)');
    expect(() => parseAddStreamRequest({ detectorId: "laya" })).toThrow(
      'stream "laya" was removed (ADR 0009)',
    );
  });

  it("rejects malformed start bodies with the frozen error codes", () => {
    const bad: readonly unknown[] = [
      null,
      "x",
      {},
      { targetDir: "relative/path", streams: ["oss"] },
      { targetDir: "/r", streams: [] },
      { targetDir: "/r", streams: ["bad id!"] },
      { targetDir: "/r", streams: ["oss"], ossTools: [] },
      { targetDir: "/r", streams: ["oss"], ossTools: ["nope"] },
      { targetDir: "/r", streams: ["oss"], judge: "jev" },
      { targetDir: "/r", streams: ["oss"], deadlineAt: "not-a-date" },
      { targetDir: "/r", streams: ["oss"], resumeFrom: 5 },
      { targetDir: "/r", streams: ["oss"], reveal: "yes" },
    ];
    for (const body of bad) {
      expect(() => parseStartScanRequest(body)).toThrow(UiApiError);
    }
    expect(() =>
      parseStartScanRequest({
        targetDir: "/r",
        streams: ["oss"],
        ossTools: [],
      }),
    ).toThrow(/empty-oss-tools|ossTools/);
  });

  it("rejects the deferred judge field instead of silently accepting it", () => {
    expect(() =>
      parseStartScanRequest({
        targetDir: "/repo",
        streams: ["oss"],
        judge: "jev",
      }),
    ).toThrow(/judge.*no longer supported/i);
  });

  it("parseAddStreamRequest / parseExportRequest", () => {
    expect(parseAddStreamRequest({ detectorId: "agw" })).toEqual({
      detectorId: "agw",
    });
    expect(
      parseAddStreamRequest({
        detectorId: "oss",
        ossTools: ["gitleaks"],
        acknowledgeDrift: true,
      }),
    ).toEqual({
      detectorId: "oss",
      ossTools: ["gitleaks"],
      acknowledgeDrift: true,
    });
    expect(() => parseAddStreamRequest({})).toThrow(UiApiError);
    expect(() => parseAddStreamRequest({ detectorId: "bad id" })).toThrow(
      UiApiError,
    );
    expect(parseExportRequest({})).toEqual({});
    expect(parseExportRequest({ outDir: "/reports/out" })).toEqual({
      outDir: "/reports/out",
    });
    expect(() => parseExportRequest({ outDir: 3 })).toThrow(UiApiError);
  });
});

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

describe("filter helpers", () => {
  const findings: readonly Finding[] = [
    finding({
      id: "f1",
      kind: "person-name",
      severity: "high",
      detectors: ["agw"],
      paths: ["src/hr/a.ts"],
      excerpt: "Ив**ов",
    }),
    finding({
      id: "f2",
      kind: "credential-secret",
      severity: "low",
      detectors: ["oss", "agw"],
      paths: ["src/cfg/b.ts"],
      excerpt: "AK…LE",
    }),
  ];

  it("filterApiFindings applies kind/detector/severity/q", () => {
    expect(filterApiFindings(findings, { kind: "person-name" })).toHaveLength(
      1,
    );
    expect(filterApiFindings(findings, { detector: "oss" })).toHaveLength(1);
    expect(filterApiFindings(findings, { severity: "low" })).toHaveLength(1);
    expect(filterApiFindings(findings, { q: "hr" })).toHaveLength(1);
    expect(filterApiFindings(findings, { q: "credential" })).toHaveLength(1);
    expect(filterApiFindings(findings, {})).toHaveLength(2);
  });

  it("filterApiFiles applies verdict and directory (containing dir)", () => {
    const rows = [
      {
        path: "src/hr/a.ts",
        sha256: "",
        verdict: "flagged" as const,
        skipReason: undefined,
        errorCode: undefined,
        streams: new Map(),
      },
      {
        path: "src/b.ts",
        sha256: "",
        verdict: "clean" as const,
        skipReason: undefined,
        errorCode: undefined,
        streams: new Map(),
      },
      {
        path: "top.ts",
        sha256: "",
        verdict: "flagged" as const,
        skipReason: undefined,
        errorCode: undefined,
        streams: new Map(),
      },
    ];
    expect(filterApiFiles(rows, { verdict: "flagged" })).toHaveLength(2);
    expect(filterApiFiles(rows, { directory: "src" })).toHaveLength(1);
    expect(filterApiFiles(rows, { directory: "" })).toHaveLength(1);
    expect(filterApiFiles(rows, {})).toHaveLength(3);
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
