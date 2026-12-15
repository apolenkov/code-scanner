import { mkdtempSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { DetectorId, Finding, GroupCompleted, PiReviewProvenance } from "@codescan/core";
import type { GroupStreamStatus, HistoryFileRow } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { expect, it } from "vitest";

import { historicJevFingerprint } from "../../../exit-code/judge-overlay.js";
import { createStateCell, setCell } from "../../../scan-command/state-cell.js";
import { updateField } from "../../../test-utils/async-fixture/mutable-fixture.js";
import {
  detailOf,
  openScanWith,
  openStore,
  requestSnapshot,
  roots,
  stores,
} from "../../../test-utils/ui-api/ui-read.fixture.js";
import type { UiRouteContext } from "../../resume/routes.js";
import { buildScanDetail, filterApiFindings, toApiFileRow, uiReadStoreFrom } from "../read.js";
import { listScans, scanFiles } from "../read-routes.js";

export const openFileStore = (): {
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

export const seedHistoricalJudgment = (
  ...[dbPath, scanId, findingId, inputHash]: [
    dbPath: string,
    scanId: string,
    findingId: string,
    inputHash: string,
  ]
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

const finding = (id: string, detector: DetectorId, confidence: Finding["confidence"]): Finding => ({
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

const groupCoreOf = (sha256: string): GroupCompleted["scan"]["group"] => ({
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
});

const scanForGroup = (sha256: string): GroupCompleted["scan"] => ({
  group: groupCoreOf(sha256),
  findings: [finding("agw-id", "agw", "high"), finding("oss-id", "oss", "medium")],
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: false,
  perStream: new Map<DetectorId, "checked">([
    ["agw", "checked"],
    ["oss", "checked"],
  ]),
});

export const group = (sha256: string): GroupCompleted => ({
  sha256,
  paths: ["src/a.ts"],
  scan: scanForGroup(sha256),
  resumeKeys: [`${sha256}|agw`, `${sha256}|oss`],
});

const openScanFenced = (store: ReturnType<typeof openHistory>, owner: string): void => {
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

export function caseStep0012(STALE: 45_000): void {
  it("marks a running scan whose lease went stale", () => {
    const t = { now: 1000 };
    const store = openHistory(":memory:", { now: () => t.now });
    stores.push(store);
    const owner = store.acquireRun("scan-1", "dead-owner", STALE);
    if (owner === undefined) throw new Error("expected the run lease");
    openScanFenced(store, owner);
    updateField(t, "now", (currentValue) => currentValue + (STALE + 1));

    expect(detailOf(store, "scan-1").interrupted).toBe(true);
  });
  it("marks an unfenced running scan that holds no lease at all", () => {
    const store = openStore();
    openScanWith(store);

    expect(detailOf(store, "scan-1").interrupted).toBe(true);
  });
}

export function caseStep0013(STALE: 45_000): void {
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
}

export function caseSetup0005(): HistoryFileRow {
  return {
    path: "src/a.ts",
    sha256: "a".repeat(64),
    verdict: "clean",
    skipReason: undefined,
    errorCode: undefined,
    streams: new Map<DetectorId, GroupStreamStatus>([["oss", "checked"]]),
  };
}

export function caseStep0006(checked: HistoryFileRow): void {
  expect(toApiFileRow(checked).tools).toEqual({
    gitleaks: "checked",
    fio: "checked",
  });
  ["oss-gitleaks-spawn", "oss-fio-timeout"].forEach((errorCode) => {
    {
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
  });
  expect(toApiFileRow(checked, ["fio"]).tools).toEqual({ fio: "checked" });
}

export function splitStep0001(store: import("@codescan/history").HistoryStore): void {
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
}

function splitStep0002(disabledStore: import("@codescan/history").HistoryStore): void {
  expect(detailOf(disabledStore, "scan-1")).toHaveProperty("piProvenance", null);
}

interface SplitStep0003Context {
  readonly context: UiRouteContext;
  readonly response: ServerResponse;
  readonly responseBody: import("../../../scan-command/state-cell.js").StateCell<
    string | undefined
  >;
  readonly tools: { readonly fio: "checked"; readonly gitleaks?: "checked" };
}

function splitStep0003(splitContext: SplitStep0003Context): void {
  const { context, response, responseBody, tools } = splitContext;
  scanFiles(
    { ctx: context, res: response, url: new URL("http://localhost/api/scans/scan-1/files") },
    "scan-1",
  );
  const bodyText = responseBody.get();
  if (bodyText === undefined) throw new Error("expected JSON response");
  const payload = JSON.parse(bodyText) as {
    readonly items: readonly {
      readonly tools: Readonly<Record<string, string>>;
    }[];
  };
  expect(payload.items[0]?.tools).toEqual(tools);
}

function splitStep0004(
  context: UiRouteContext,
  response: ServerResponse,
  responseBody: import("../../../scan-command/state-cell.js").StateCell<string | undefined>,
): void {
  scanFiles(
    { ctx: context, res: response, url: new URL("http://localhost/api/scans/scan-1/files") },
    "scan-1",
  );
  const bodyText = responseBody.get();
  if (bodyText === undefined) throw new Error("expected JSON response");
  const payload = JSON.parse(bodyText) as {
    readonly items: readonly Record<string, unknown>[];
  };
  expect(payload.items[0]).toMatchObject({
    piStatus: "checked",
    piReason: "laya-threshold",
    piSelectionReason: "laya-threshold",
  });
  expect(payload.items[0]).not.toHaveProperty("layaAssessment");
}

interface SplitStep0005Context {
  readonly context: UiRouteContext;
  readonly response: ServerResponse;
  readonly responseBody: import("../../../scan-command/state-cell.js").StateCell<
    string | undefined
  >;
  readonly fileLoads: import("../../../scan-command/state-cell.js").StateCell<number>;
}

export function splitStep0005(splitContext: SplitStep0005Context): void {
  const { context, response, responseBody, fileLoads } = splitContext;
  listScans(context, response, new URL("http://localhost/api/scans"));
  const bodyText = responseBody.get();
  if (bodyText === undefined) throw new Error("expected JSON response");
  const payload = JSON.parse(bodyText) as {
    readonly scans: readonly {
      readonly counts: { readonly files: number };
      readonly coverage: Record<string, { readonly checked: number }>;
    }[];
  };
  expect(payload.scans).toHaveLength(1);
  expect(payload.scans[0]?.counts.files).toBe(1);
  expect(payload.scans[0]?.coverage.agw?.checked).toBe(1);
  expect(fileLoads.get()).toBe(1);
}

function splitStep0007(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0002(disabledStore);
}

function splitStep0008(context: UiRouteContext): void {
  const responseBody = createStateCell<string | undefined>(undefined);
  const response = {
    setHeader: () => undefined,
    writeHead: () => undefined,
    end: (body?: string) => {
      setCell(responseBody, body);
    },
  } as unknown as ServerResponse;
  splitStep0004(context, response, responseBody);
}

export function splitStep0010(disabledStore: import("@codescan/history").HistoryStore): void {
  splitStep0007(disabledStore);
}

type SplitObject0001Type = Pick<
  {
    piCoverage: {
      eligible: number;
      selected: number;
      checked: number;
      notSelected: number;
      calls: number;
      errors: number;
      technicalSkipped: number;
      mode: "triage";
      threshold: number;
    };
    layaAssessments: never[];
    piProvenance: null;
  },
  "piCoverage" | "layaAssessments" | "piProvenance"
>;

export function splitObject0001(
  coverage: import("@codescan/core").PiCoverageCounts & {
    readonly mode: "triage";
    readonly threshold: number;
  },
): SplitObject0001Type {
  return {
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
  };
}

export function splitStep0027(
  store: import("@codescan/history").HistoryStore,
  coverage: import("@codescan/core").PiCoverageCounts & {
    readonly mode: "triage";
    readonly threshold: number;
  },
  provenance: PiReviewProvenance,
): void {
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
}

export function splitStep0029(): void {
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
}

export function splitStep0030(
  coverage: import("@codescan/core").PiCoverageCounts & {
    readonly mode: "triage";
    readonly threshold: number;
  },
  provenance: PiReviewProvenance,
): void {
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
}

export function splitStep0031(
  store: import("@codescan/history").HistoryStore,
  tools: { readonly fio: "checked"; readonly gitleaks?: "checked" },
): void {
  const context = {
    store: uiReadStoreFrom(store),
  } as UiRouteContext;
  const responseBody = createStateCell<string | undefined>(undefined);
  const response = {
    setHeader: () => undefined,
    writeHead: () => undefined,
    end: (body?: string) => {
      setCell(responseBody, body);
    },
  } as unknown as ServerResponse;
  splitStep0003({ context, response, responseBody, tools });
}

export function splitStep0033(store: import("@codescan/history").HistoryStore): void {
  const context = {
    store: uiReadStoreFrom(store),
    contextEnabled: true,
    readJsonBody: () => Promise.resolve(undefined),
    now: () => 2000,
    homeDir: () => "/synthetic-home",
  } as UiRouteContext;
  splitStep0008(context);
}
