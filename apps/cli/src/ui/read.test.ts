import { mkdtempSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type {
  DetectorId,
  Finding,
  GroupCompleted,
  PiCoverageSummary,
  PiReviewProvenance,
} from "@codescan/core";
import { fuseFindings } from "@codescan/core";
import type { GroupStreamStatus, HistoryFileRow } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import { historicJevFingerprint, judgmentInputHash } from "../judge-overlay.js";
import {
  cleanupFixtures,
  detailOf,
  openScanWith,
  openStore,
  requestSnapshot,
  roots,
  stores,
} from "../test-utils/ui-read.fixture.js";
import {
  buildScanDetail,
  filterApiFindings,
  toApiFileRow,
  uiReadStoreFrom,
} from "./read.js";
import { listScans, scanFiles } from "./read-routes.js";
import type { UiRouteContext } from "./routes.js";

const openFileStore = (): {
  readonly store: ReturnType<typeof openHistory>;
  readonly dbPath: string;
} => {
  const root = mkdtempSync(join(tmpdir(), "code-scanner-ui-read-test-"));
  roots.push(root);
  const dbPath = join(root, "history.db");
  const store = openHistory(dbPath);
  stores.push(store);
  return { store, dbPath };
};

const seedHistoricalJudgment = (
  dbPath: string,
  scanId: string,
  findingId: string,
  inputHash: string,
): void => {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT INTO judgments
         (scan_id, finding_id, input_hash, judge_fp, confidence)
       VALUES (?, ?, ?, ?, 'low')`,
    ).run(scanId, findingId, inputHash, historicJevFingerprint());
  } finally {
    db.close();
  }
};

const finding = (
  id: string,
  detector: DetectorId,
  confidence: Finding["confidence"],
): Finding => ({
  id,
  paths: ["src/a.ts"],
  kind: "person-name",
  detectors: [detector],
  severity: confidence,
  span: { startLine: 8, endLine: 8 },
  excerpt: "A*** S****",
  confidence,
  detectorVersion: `${detector}@1.0.0`,
});

const group = (sha256: string): GroupCompleted => ({
  sha256,
  paths: ["src/a.ts"],
  scan: {
    group: {
      canonical: {
        path: "src/a.ts",
        absPath: "/repo/src/a.ts",
        mode: 0o10_0644,
        sha256,
        sizeBytes: 10,
      },
      members: [
        {
          path: "src/a.ts",
          absPath: "/repo/src/a.ts",
          mode: 0o10_0644,
          sha256,
          sizeBytes: 10,
        },
      ],
      paths: ["src/a.ts"],
    },
    findings: [
      finding("agw-id", "agw", "high"),
      finding("oss-id", "oss", "medium"),
    ],
    errorCode: undefined,
    diagnostics: [],
    usageByDetector: new Map(),
    piCalled: false,
    perStream: new Map<DetectorId, "checked">([
      ["agw", "checked"],
      ["oss", "checked"],
    ]),
  },
  resumeKeys: [`${sha256}|agw`, `${sha256}|oss`],
});

const openScanFenced = (
  store: ReturnType<typeof openHistory>,
  owner: string,
): void => {
  store.openScan(
    {
      id: "scan-1",
      targetDir: "/repo",
      streams: ["agw"],
      configHash: "cfg",
      reveal: false,
      total: 0,
      startedAt: 1000,
      request: requestSnapshot(),
    },
    owner,
  );
};

afterEach(cleanupFixtures);

describe("uiReadStoreFrom judge overlay", () => {
  it("serves fused judged findings to severity filters and scan counts", () => {
    const { store, dbPath } = openFileStore();
    const sha256 = "a".repeat(64);
    store.openScan({
      id: "scan-1",
      targetDir: "/repo",
      streams: ["agw", "oss"],
      configHash: "batch-config",
      reveal: false,
      total: 1,
      startedAt: 1000,
      request: {
        v: 1,
        streams: ["agw", "oss"],
        judge: "jev",
        maxFileBytes: 1024,
        inputHashes: {
          internalDomains: "domains",
          roster: "roster",
          customSpecs: "specs",
        },
        detectors: [historicJevFingerprint(), "oss@1.0.0", "agw@1.0.0"],
      },
    });
    store.recordGroup("scan-1", group(sha256));
    const base = fuseFindings(group(sha256).scan.findings)[0];
    if (base === undefined) throw new Error("expected fused finding");
    seedHistoricalJudgment(
      dbPath,
      "scan-1",
      base.id,
      judgmentInputHash(base, new Map([["src/a.ts", sha256]])),
    );

    const reader = uiReadStoreFrom(store);
    const findings = reader.consolidatedFindings("scan-1");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ confidence: "low", severity: "low" });
    expect(filterApiFindings(findings, { severity: "low" })).toHaveLength(1);
    expect(filterApiFindings(findings, { severity: "high" })).toHaveLength(0);
    expect(reader.scanCounts("scan-1")).toMatchObject({
      findings: 1,
      flagged: 1,
      files: 1,
    });
    const record = store.getScan("scan-1");
    if (record === undefined) throw new Error("expected scan row");
    expect(buildScanDetail(reader, undefined, record).counts.findings).toBe(1);
  });
});

describe("Pi evidence in scan read DTOs", () => {
  const coverage: PiCoverageSummary = {
    mode: "triage",
    threshold: 0.3,
    eligible: 2,
    selected: 1,
    checked: 1,
    notSelected: 1,
    errors: 0,
    technicalSkipped: 0,
    calls: 1,
  };
  const provenance: PiReviewProvenance = {
    providerId: "relay",
    modelId: "review-model",
    modelRevision: "unknown",
    routeFingerprint: "route-fingerprint",
    detectorVersion: "pi@1.0.0",
    contractVersion: "pi-review-v1",
  };

  it("projects safe aggregate coverage and provenance from history", () => {
    const store = openStore();
    openScanWith(store);
    store.finishScan(
      "scan-1",
      "completed",
      {
        pi: {
          piCoverage: coverage,
          layaAssessments: [],
          piProvenance: provenance,
        },
      },
      2000,
    );

    expect(detailOf(store, "scan-1")).toMatchObject({
      piCoverage: coverage,
      piProvenance: provenance,
    });
  });

  it("preserves explicit null provenance and drops malformed provenance", () => {
    const store = openStore();
    openScanWith(store);
    store.finishScan(
      "scan-1",
      "completed",
      {
        pi: {
          piCoverage: coverage,
          layaAssessments: [],
          piProvenance: { ...provenance, apiKey: "sentinel-secret" },
        },
      },
      2000,
    );

    const detail = detailOf(store, "scan-1");
    expect(detail).toMatchObject({ piCoverage: coverage });
    expect(detail).not.toHaveProperty("piProvenance");
    expect(JSON.stringify(detail)).not.toContain("sentinel-secret");

    const disabledStore = openStore();
    openScanWith(disabledStore);
    disabledStore.finishScan(
      "scan-1",
      "completed",
      {
        pi: {
          piCoverage: {
            ...coverage,
            eligible: 0,
            selected: 0,
            checked: 0,
            notSelected: 0,
            calls: 0,
          },
          layaAssessments: [],
          piProvenance: null,
        },
      },
      2000,
    );
    expect(detailOf(disabledStore, "scan-1")).toHaveProperty(
      "piProvenance",
      null,
    );
  });

  it("omits coverage with inconsistent selected outcome counts", () => {
    const store = openStore();
    openScanWith(store);
    store.finishScan(
      "scan-1",
      "completed",
      {
        pi: {
          piCoverage: { ...coverage, checked: 0 },
          layaAssessments: [],
          piProvenance: provenance,
        },
      },
      2000,
    );

    expect(detailOf(store, "scan-1")).not.toHaveProperty("piCoverage");
  });

  it("preserves the path-level Pi status, reason, and selection reason", () => {
    const row: HistoryFileRow = {
      path: "src/a.ts",
      sha256: "a".repeat(64),
      verdict: "clean",
      skipReason: undefined,
      errorCode: undefined,
      streams: new Map<DetectorId, "checked">([["pi", "checked"]]),
      piStatus: "checked",
      piReason: "laya-threshold",
      piSelectionReason: "laya-threshold",
    };

    expect(toApiFileRow(row)).toMatchObject({
      piStatus: "checked",
      piReason: "laya-threshold",
      piSelectionReason: "laya-threshold",
    });
  });

  it("maps an oss error to both tools — a failed engine voids its sibling", () => {
    const checked: HistoryFileRow = {
      path: "src/a.ts",
      sha256: "a".repeat(64),
      verdict: "clean",
      skipReason: undefined,
      errorCode: undefined,
      streams: new Map<DetectorId, GroupStreamStatus>([["oss", "checked"]]),
    };
    expect(toApiFileRow(checked).tools).toEqual({
      gitleaks: "checked",
      fio: "checked",
    });
    // The oss detector drops the sibling engine's output on any error
    // (errorResult discards FIO findings on a gitleaks failure and vice
    // versa), so a per-tool "checked" next to "error" would be a lie.
    for (const errorCode of ["oss-gitleaks-spawn", "oss-fio-timeout"]) {
      const failed: HistoryFileRow = {
        ...checked,
        verdict: "error",
        errorCode,
        streams: new Map<DetectorId, GroupStreamStatus>([["oss", "error"]]),
      };
      expect(toApiFileRow(failed).tools).toEqual({
        gitleaks: "error",
        fio: "error",
      });
      expect(toApiFileRow(failed, ["fio"]).tools).toEqual({ fio: "error" });
    }
    expect(toApiFileRow(checked, ["fio"]).tools).toEqual({ fio: "checked" });
  });

  it.each([
    ["running", "oss:gitleaks", { fio: "checked" }],
    ["failed", "oss:gitleaks", { fio: "checked" }],
    ["stopped-manual", "oss:gitleaks", { fio: "checked" }],
    ["completed", "oss", { fio: "checked", gitleaks: "checked" }],
  ] as const)(
    "files catalogue respects %s run %s",
    (status, streamKey, tools) => {
      const store = openStore();
      openScanWith(store, {
        request: requestSnapshot({ streams: ["oss"], ossTools: ["fio"] }),
      });
      store.recordGroup("scan-1", group("b".repeat(64)));
      store.finishScan("scan-1", "completed", undefined, 2000);
      const runId = store.openStreamRun("scan-1", streamKey, "oss@1", "cfg", {
        startedAt: 3000,
      });
      if (status !== "running") {
        store.finishScanRun(runId, { status, finishedAt: 4000 });
      }
      const context = {
        store: uiReadStoreFrom(store),
      } as UiRouteContext;
      let responseBody: string | undefined;
      const response = {
        setHeader: () => undefined,
        writeHead: () => undefined,
        end: (body?: string) => {
          responseBody = body;
        },
      } as unknown as ServerResponse;
      scanFiles(
        context,
        response,
        new URL("http://localhost/api/scans/scan-1/files"),
        "scan-1",
      );
      if (responseBody === undefined) throw new Error("expected JSON response");
      const payload = JSON.parse(responseBody) as {
        readonly items: readonly {
          readonly tools: Readonly<Record<string, string>>;
        }[];
      };
      expect(payload.items[0]?.tools).toEqual(tools);
    },
  );

  it("serves persisted Pi evidence on the files route", () => {
    const store = openStore();
    openScanWith(store);
    const sha256 = "b".repeat(64);
    const completed = group(sha256);
    store.recordGroup("scan-1", {
      ...completed,
      scan: {
        ...completed.scan,
        piStatus: "checked",
        piReason: "laya-threshold",
        piSelectionReason: "laya-threshold",
      },
    });

    const context = {
      store: uiReadStoreFrom(store),
      contextEnabled: true,
      readJsonBody: () => Promise.resolve(undefined),
      now: () => 2000,
      homeDir: () => "/synthetic-home",
    } as UiRouteContext;
    let responseBody: string | undefined;
    const response = {
      setHeader: () => undefined,
      writeHead: () => undefined,
      end: (body?: string) => {
        responseBody = body;
      },
    } as unknown as ServerResponse;

    scanFiles(
      context,
      response,
      new URL("http://localhost/api/scans/scan-1/files"),
      "scan-1",
    );
    if (responseBody === undefined) throw new Error("expected JSON response");
    const payload = JSON.parse(responseBody) as {
      readonly items: readonly Record<string, unknown>[];
    };

    expect(payload.items[0]).toMatchObject({
      piStatus: "checked",
      piReason: "laya-threshold",
      piSelectionReason: "laya-threshold",
    });
    expect(payload.items[0]).not.toHaveProperty("layaAssessment");
  });
});

describe("listScans file rows", () => {
  it("loads file rows once per scan", () => {
    const store = openStore();
    openScanWith(store);
    store.recordGroup("scan-1", group("b".repeat(64)));
    const mutable = store as unknown as {
      consolidatedFiles: typeof store.consolidatedFiles;
    };
    const inner = mutable.consolidatedFiles.bind(store);
    let fileLoads = 0;
    mutable.consolidatedFiles = (scanId: string) => {
      fileLoads += 1;
      return inner(scanId);
    };
    const context = {
      store: uiReadStoreFrom(store),
      contextEnabled: true,
      readJsonBody: () => Promise.resolve(undefined),
      now: () => 2000,
      homeDir: () => "/synthetic-home",
    } as UiRouteContext;
    let responseBody: string | undefined;
    const response = {
      setHeader: () => undefined,
      writeHead: () => undefined,
      end: (body?: string) => {
        responseBody = body;
      },
    } as unknown as ServerResponse;
    listScans(context, response, new URL("http://localhost/api/scans"));
    if (responseBody === undefined) throw new Error("expected JSON response");
    const payload = JSON.parse(responseBody) as {
      readonly scans: readonly {
        readonly counts: { readonly files: number };
        readonly coverage: Record<string, { readonly checked: number }>;
      }[];
    };
    expect(payload.scans).toHaveLength(1);
    expect(payload.scans[0]?.counts.files).toBe(1);
    expect(payload.scans[0]?.coverage.agw?.checked).toBe(1);
    expect(fileLoads).toBe(1);
  });
});

describe("buildScanDetail interrupted flag", () => {
  const STALE = 45_000;

  it("marks a running scan whose lease went stale", () => {
    const t = { now: 1000 };
    const store = openHistory(":memory:", { now: () => t.now });
    stores.push(store);
    const owner = store.acquireRun("scan-1", "dead-owner", STALE);
    if (owner === undefined) throw new Error("expected the run lease");
    openScanFenced(store, owner);
    t.now += STALE + 1;

    expect(detailOf(store, "scan-1").interrupted).toBe(true);
  });

  it("marks an unfenced running scan that holds no lease at all", () => {
    const store = openStore();
    openScanWith(store);

    expect(detailOf(store, "scan-1").interrupted).toBe(true);
  });

  it("leaves a live run and a finished scan unmarked", () => {
    const store = openStore();
    const owner = store.acquireRun("scan-1", "live-owner", STALE);
    if (owner === undefined) throw new Error("expected the run lease");
    openScanFenced(store, owner);
    expect(detailOf(store, "scan-1")).not.toHaveProperty("interrupted");

    store.finishScan("scan-1", "completed", undefined, 2000, { owner });
    store.releaseRun(owner);
    expect(detailOf(store, "scan-1")).not.toHaveProperty("interrupted");
  });
});
