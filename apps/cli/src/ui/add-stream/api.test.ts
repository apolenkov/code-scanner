import type { Finding } from "@codescan/core";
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

afterEach(cleanupFixtures);

describe("uiReadStoreFrom — typed HistoryStore adapter", () => {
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

  it("filters by repo substring (basename, case-insensitive)", () => {
    const store = openStore();
    store.openScan(scanInput({ id: "s1", targetDir: "/repos/erp-monolith" }));
    store.openScan(scanInput({ id: "s2", targetDir: "/repos/billing" }));
    const reader = uiReadStoreFrom(store);
    const page = reader.listScans({ limit: 50, offset: 0, repo: "ERP" });
    expect(page.total).toBe(1);
    expect(page.items[0]?.id).toBe("s1");
  });

  splitStep0007();
});

describe("query validators", () => {
  caseStep0003();
  caseStep0004();
  caseStep0005();
});

describe("body validators", () => {
  it("parseStartScanRequest: minimal and full valid bodies", () => {
    expect(parseStartScanRequest({ targetDir: "/repo", streams: ["agw"] })).toEqual({
      targetDir: "/repo",
      streams: ["agw"],
    });
    splitStep0002();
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
    expect(() => parseStartScanRequest({ targetDir: "/repo", streams: ["pi", "laya"] })).toThrow(
      'stream "laya" was removed (ADR 0009)',
    );
    expect(() => parseAddStreamRequest({ detectorId: "laya" })).toThrow(
      'stream "laya" was removed (ADR 0009)',
    );
  });

  splitStep0008();
});

describe("filter helpers", () => {
  const findings: readonly Finding[] = [...splitArray0002()];

  it("filterApiFindings applies kind/detector/severity/q", () => {
    splitStep0010(findings);
  });

  it("filterApiFiles applies verdict and directory (containing dir)", () => {
    const rows: readonly import("@codescan/history").HistoryFileRow[] = [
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
      ...splitArray0003(),
    ];
    splitStep0020(rows);
  });
});

const caseConst0006: readonly unknown[] = [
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

function caseStep0007(bad: readonly unknown[]): void {
  bad.forEach((body) => {
    {
      expect(() => parseStartScanRequest(body)).toThrow(UiApiError);
    }
  });
  expect(() =>
    parseStartScanRequest({
      targetDir: "/r",
      streams: ["oss"],
      ossTools: [],
    }),
  ).toThrow(/empty-oss-tools|ossTools/);
}

function caseStep0003(): void {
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
}

function caseStep0004(): void {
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
}

function caseStep0005(): void {
  it("parseFilesQuery: verdict + directory + paging", () => {
    expect(parseFilesQuery(url("/f?verdict=flagged&directory=src/hr"))).toEqual({
      verdict: "flagged",
      directory: "src/hr",
      limit: expect.any(Number) as number,
      offset: 0,
    });
    expect(() => parseFilesQuery(url("/f?verdict=nope"))).toThrow(/verdict/);
  });
}

function splitStep0001(): void {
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
}

function splitStep0002(): void {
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
}

function splitStep0003(store: import("@codescan/history").HistoryStore): void {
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
}

function splitStep0004(): void {
  expect(() => parseAddStreamRequest({})).toThrow(UiApiError);
  expect(() => parseAddStreamRequest({ detectorId: "bad id" })).toThrow(UiApiError);
  expect(parseExportRequest({})).toEqual({});
  expect(parseExportRequest({ outDir: "/reports/out" })).toEqual({
    outDir: "/reports/out",
  });
  expect(() => parseExportRequest({ outDir: 3 })).toThrow(UiApiError);
}

function splitStep0005(): void {
  it("streams bounded history pages and retains only the requested matches", () => {
    const store = openStore();
    Array.from({ length: 205 }, (_, item) => item).forEach((index) => {
      {
        store.openScan(
          scanInput({
            id: `scan-${String(index)}`,
            targetDir: `/repos/${index % 3 === 0 ? "match" : "other"}-${String(index)}`,
            startedAt: 1000 + index,
          }),
        );
      }
    });
    splitStep0003(store);
  });
  splitStep0001();
}

function splitStep0006(): void {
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
    splitStep0004();
  });
}

function splitStep0007(): void {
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
  splitStep0005();
}

function splitStep0008(): void {
  it("rejects malformed start bodies with the frozen error codes", () => {
    const bad = caseConst0006;
    caseStep0007(bad);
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
  splitStep0006();
}

function splitStep0009(rows: readonly import("@codescan/history").HistoryFileRow[]): void {
  expect(filterApiFiles(rows, { verdict: "flagged" })).toHaveLength(2);
  expect(filterApiFiles(rows, { directory: "src" })).toHaveLength(1);
  expect(filterApiFiles(rows, { directory: "" })).toHaveLength(1);
  expect(filterApiFiles(rows, {})).toHaveLength(3);
}

function splitStep0010(findings: readonly Finding[]): void {
  expect(filterApiFindings(findings, { kind: "person-name" })).toHaveLength(1);
  expect(filterApiFindings(findings, { detector: "oss" })).toHaveLength(1);
  expect(filterApiFindings(findings, { severity: "low" })).toHaveLength(1);
  expect(filterApiFindings(findings, { q: "hr" })).toHaveLength(1);
  expect(filterApiFindings(findings, { q: "credential" })).toHaveLength(1);
  expect(filterApiFindings(findings, {})).toHaveLength(2);
}

function splitStep0011(rows: readonly import("@codescan/history").HistoryFileRow[]): void {
  splitStep0009(rows);
}

function splitStep0012(rows: readonly import("@codescan/history").HistoryFileRow[]): void {
  splitStep0011(rows);
}

function splitStep0013(rows: readonly import("@codescan/history").HistoryFileRow[]): void {
  splitStep0012(rows);
}

function splitStep0014(rows: readonly import("@codescan/history").HistoryFileRow[]): void {
  splitStep0013(rows);
}

function splitStep0015(rows: readonly import("@codescan/history").HistoryFileRow[]): void {
  splitStep0014(rows);
}

function splitStep0016(rows: readonly import("@codescan/history").HistoryFileRow[]): void {
  splitStep0015(rows);
}

function splitStep0017(rows: readonly import("@codescan/history").HistoryFileRow[]): void {
  splitStep0016(rows);
}

function splitStep0018(rows: readonly import("@codescan/history").HistoryFileRow[]): void {
  splitStep0017(rows);
}

function splitStep0019(rows: readonly import("@codescan/history").HistoryFileRow[]): void {
  splitStep0018(rows);
}

function splitStep0020(rows: readonly import("@codescan/history").HistoryFileRow[]): void {
  splitStep0019(rows);
}

type SplitArray0001Type = readonly Finding[];
function splitArray0001(): SplitArray0001Type {
  return [
    finding({
      id: "f2",
      kind: "credential-secret",
      severity: "low",
      detectors: ["oss", "agw"],
      paths: ["src/cfg/b.ts"],
      excerpt: "AK…LE",
    }),
  ];
}

type SplitArray0002Type = readonly Finding[];
function splitArray0002(): SplitArray0002Type {
  return [
    finding({
      id: "f1",
      kind: "person-name",
      severity: "high",
      detectors: ["agw"],
      paths: ["src/hr/a.ts"],
      excerpt: "Ив**ов",
    }),
    ...splitArray0001(),
  ];
}

type SplitArray0003Type = readonly import("@codescan/history").HistoryFileRow[];
function splitArray0003(): SplitArray0003Type {
  return [
    {
      path: "top.ts",
      sha256: "",
      verdict: "flagged" as const,
      skipReason: undefined,
      errorCode: undefined,
      streams: new Map(),
    },
  ];
}
