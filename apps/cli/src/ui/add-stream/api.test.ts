import type { Finding } from "@codescan/core";
import type { HistoryFileRow } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanupFixtures, finding, openStore } from "../../test-utils/ui-api/ui-api.fixture.js";
import { completedGroup, scanInput } from "../../test-utils/ui-api/ui-fixtures.js";
import { filterApiFiles, filterApiFindings, uiReadStoreFrom } from "../read/read.js";
import {
  parseAddStreamRequest,
  parseExportRequest,
  parseFilesQuery,
  parseFindingsQuery,
  parseScanListQuery,
  parseStartScanRequest,
  UiApiError,
} from "./api.js";

const url = (path: string): URL => new URL(path, "http://localhost");

const sampleFindings = (): readonly Finding[] => [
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

const sampleFileRows = (): readonly HistoryFileRow[] => [
  {
    path: "src/hr/a.ts",
    sha256: "",
    verdict: "flagged",
    skipReason: undefined,
    errorCode: undefined,
    streams: new Map(),
  },
  {
    path: "src/b.ts",
    sha256: "",
    verdict: "clean",
    skipReason: undefined,
    errorCode: undefined,
    streams: new Map(),
  },
  {
    path: "top.ts",
    sha256: "",
    verdict: "flagged",
    skipReason: undefined,
    errorCode: undefined,
    streams: new Map(),
  },
];

afterEach(cleanupFixtures);

describe("uiReadStoreFrom — scan paging", () => {
  it("pages scans newest-first with total", () => {
    const store = openStore();
    store.openScan(scanInput({ id: "s1", startedAt: 1000 }));
    store.openScan(scanInput({ id: "s2", targetDir: "/repos/billing", startedAt: 2000 }));
    store.openScan(scanInput({ id: "s3", targetDir: "/repos/erp-two", startedAt: 3000 }));
    const reader = uiReadStoreFrom(store);
    const page = reader.listScans({ limit: 2, offset: 0 });
    expect(page.total).toBe(3);
    expect(page.items.map((s) => s.id)).toEqual(["s3", "s2"]);
    expect(reader.listScans({ limit: 2, offset: 2 }).items.map((s) => s.id)).toEqual(["s1"]);
  });
});

describe("uiReadStoreFrom — scan filtering", () => {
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
});

describe("uiReadStoreFrom — history streaming", () => {
  it("streams bounded history pages and retains only the requested matches", () => {
    const store = openStore();
    Array.from({ length: 205 }, (_, item) => item).forEach((index) => {
      store.openScan(
        scanInput({
          id: `scan-${String(index)}`,
          targetDir: `/repos/${index % 3 === 0 ? "match" : "other"}-${String(index)}`,
          startedAt: 1000 + index,
        }),
      );
    });
    const listScans = vi.spyOn(store, "listScans");
    const page = uiReadStoreFrom(store).listScans({
      limit: 2,
      offset: 1,
      repo: "MATCH",
    });
    expect(page.total).toBe(69);
    expect(page.items.map((scan) => scan.id)).toEqual(["scan-201", "scan-198"]);
    expect(listScans.mock.calls.map(([query]) => [query.limit, query.offset])).toEqual([
      [100, 0],
      [100, 100],
      [100, 200],
    ]);
  });
});

describe("uiReadStoreFrom — scan counts", () => {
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

describe("query validators — scan list", () => {
  it("parseScanListQuery: defaults, bounds and status", () => {
    expect(parseScanListQuery(url("/api/scans"))).toEqual({
      limit: 50,
      offset: 0,
    });
    expect(parseScanListQuery(url("/api/scans?limit=10&offset=5&repo=erp&status=running"))).toEqual(
      { limit: 10, offset: 5, repo: "erp", status: "running" },
    );
    expect(() => parseScanListQuery(url("/api/scans?limit=101"))).toThrow(UiApiError);
    expect(() => parseScanListQuery(url("/api/scans?limit=0"))).toThrow(/limit/);
    expect(() => parseScanListQuery(url("/api/scans?limit=x"))).toThrow(/limit/);
    expect(() => parseScanListQuery(url("/api/scans?offset=-1"))).toThrow(/offset/);
    expect(parseScanListQuery(url("/api/scans?limit=1&offset=0"))).toEqual({
      limit: 1,
      offset: 0,
    });
    expect(() => parseScanListQuery(url("/api/scans?status=bogus"))).toThrow(/status/);
  });
});

describe("query validators — findings and files", () => {
  it("parseFindingsQuery: enum filters, q, paging", () => {
    expect(
      parseFindingsQuery(url("/f?kind=person-name&detector=agw&severity=high&q=ivan&limit=5")),
    ).toEqual({
      kind: "person-name",
      detector: "agw",
      severity: "high",
      q: "ivan",
      limit: 5,
      offset: 0,
    });
    expect(() => parseFindingsQuery(url("/f?kind=bogus"))).toThrow(/kind/);
    expect(() => parseFindingsQuery(url("/f?severity=bogus"))).toThrow(/severity/);
    expect(() => parseFindingsQuery(url("/f?limit=99999"))).toThrow(UiApiError);
  });

  it("parseFilesQuery: verdict + directory + paging", () => {
    expect(parseFilesQuery(url("/f?verdict=flagged&directory=src/hr"))).toEqual({
      verdict: "flagged",
      directory: "src/hr",
      limit: expect.any(Number) as number,
      offset: 0,
    });
    expect(() => parseFilesQuery(url("/f?verdict=nope"))).toThrow(/verdict/);
  });
});

describe("start body validators — valid bodies", () => {
  it("parseStartScanRequest: minimal and full valid bodies", () => {
    expect(parseStartScanRequest({ targetDir: "/repo", streams: ["agw"] })).toEqual({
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
});

describe("start body validators — removed features", () => {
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
    expect(() => parseStartScanRequest({ targetDir: "/repo", streams: ["pi", "laya"] })).toThrow(
      'stream "laya" was removed (ADR 0009)',
    );
    expect(() => parseAddStreamRequest({ detectorId: "laya" })).toThrow(
      'stream "laya" was removed (ADR 0009)',
    );
  });
});

describe("start body validators — malformed bodies", () => {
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
    bad.forEach((body) => {
      expect(() => parseStartScanRequest(body)).toThrow(UiApiError);
    });
    expect(() =>
      parseStartScanRequest({
        targetDir: "/r",
        streams: ["oss"],
        ossTools: [],
      }),
    ).toThrow(/empty-oss-tools|ossTools/);
  });
});

describe("start body validators — deferred judge", () => {
  it("rejects the deferred judge field instead of silently accepting it", () => {
    expect(() =>
      parseStartScanRequest({
        targetDir: "/repo",
        streams: ["oss"],
        judge: "jev",
      }),
    ).toThrow(/judge.*no longer supported/i);
  });
});

describe("add-stream and export body validators", () => {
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
    expect(() => parseAddStreamRequest({ detectorId: "bad id" })).toThrow(UiApiError);
    expect(parseExportRequest({})).toEqual({});
    expect(parseExportRequest({ outDir: "/reports/out" })).toEqual({
      outDir: "/reports/out",
    });
    expect(() => parseExportRequest({ outDir: 3 })).toThrow(UiApiError);
  });
});

describe("filter helpers", () => {
  const findings = sampleFindings();

  it("filterApiFindings applies kind/detector/severity/q", () => {
    expect(filterApiFindings(findings, { kind: "person-name" })).toHaveLength(1);
    expect(filterApiFindings(findings, { detector: "oss" })).toHaveLength(1);
    expect(filterApiFindings(findings, { severity: "low" })).toHaveLength(1);
    expect(filterApiFindings(findings, { q: "hr" })).toHaveLength(1);
    expect(filterApiFindings(findings, { q: "credential" })).toHaveLength(1);
    expect(filterApiFindings(findings, {})).toHaveLength(2);
  });

  it("filterApiFiles applies verdict and directory (containing dir)", () => {
    const rows = sampleFileRows();
    expect(filterApiFiles(rows, { verdict: "flagged" })).toHaveLength(2);
    expect(filterApiFiles(rows, { directory: "src" })).toHaveLength(1);
    expect(filterApiFiles(rows, { directory: "" })).toHaveLength(1);
    expect(filterApiFiles(rows, {})).toHaveLength(3);
  });
});
