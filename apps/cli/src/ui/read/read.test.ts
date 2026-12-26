import type { PiReviewProvenance } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { afterEach, expect, it } from "vitest";

import { createStateCell, updateCell } from "../../state/state-cell.js";
import { setField, updateField } from "../../test-utils/scan/mutable-fixture.js";
import {
  cleanupFixtures,
  detailOf,
  openScanWith,
  openStore,
  stores,
} from "../../test-utils/ui/ui-read.fixture.js";
import { buildScanDetail, filterApiFindings, toApiFileRow, uiReadStoreFrom } from "./read.js";
import type { PiCoverageInput } from "./read-test/read-data-fixtures.fixture.js";
import {
  checkedOssFileRow,
  disabledPiEvidence,
  failedOssFileRow,
  group,
  openFileStore,
  openJevScan,
  openScanFenced,
  piEvidenceFileRow,
  piSummary,
  recordJudgedGroup,
} from "./read-test/read-data-fixtures.fixture.js";
import {
  fetchFilesPayload,
  fetchScansPayload,
  filesRouteContext,
  fullRouteContext,
  openOssCatalogueRun,
} from "./read-test/read-route-fixtures.fixture.js";

afterEach(cleanupFixtures);

const coverage: PiCoverageInput = {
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

const STALE = 45_000;

it("serves fused judged findings to severity filters and scan counts", () => {
  const { store, dbPath } = openFileStore();
  const contentHash = "a".repeat(64);
  openJevScan(store);
  recordJudgedGroup(store, dbPath, contentHash);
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

it("projects safe aggregate coverage and provenance from history", () => {
  const store = openStore();
  openScanWith(store);
  store.finishScan("scan-1", "completed", { pi: piSummary(coverage, provenance) }, 2000);
  expect(detailOf(store, "scan-1")).toMatchObject({
    piCoverage: coverage,
    piProvenance: provenance,
  });
});

it("drops malformed provenance without leaking secrets", () => {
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
});

it("preserves explicit null provenance", () => {
  const store = openStore();
  openScanWith(store);
  store.finishScan("scan-1", "completed", { pi: disabledPiEvidence(coverage) }, 2000);
  expect(detailOf(store, "scan-1")).toHaveProperty("piProvenance", null);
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
  const row = piEvidenceFileRow();
  expect(toApiFileRow(row)).toMatchObject({
    piStatus: "checked",
    piReason: "laya-threshold",
    piSelectionReason: "laya-threshold",
  });
});

it("maps an oss error to both tools — a failed engine voids its sibling", () => {
  const checked = checkedOssFileRow();
  expect(toApiFileRow(checked).tools).toEqual({
    gitleaks: "checked",
    fio: "checked",
  });
  ["oss-gitleaks-spawn", "oss-fio-timeout"].forEach((errorCode) => {
    const failed = failedOssFileRow(checked, errorCode);
    expect(toApiFileRow(failed).tools).toEqual({
      gitleaks: "error",
      fio: "error",
    });
    expect(toApiFileRow(failed, ["fio"]).tools).toEqual({ fio: "error" });
  });
  expect(toApiFileRow(checked, ["fio"]).tools).toEqual({ fio: "checked" });
});

it.each([
  ["running", "oss:gitleaks", { fio: "checked", gitleaks: "waiting" }],
  ["failed", "oss:gitleaks", { fio: "checked", gitleaks: "waiting" }],
  ["stopped-manual", "oss:gitleaks", { fio: "checked", gitleaks: "waiting" }],
  ["completed", "oss", { fio: "checked", gitleaks: "checked" }],
] as const)("files catalogue respects %s run %s", (status, streamKey, tools) => {
  const store = openStore();
  openOssCatalogueRun(store, streamKey, status);
  expect(fetchFilesPayload(filesRouteContext(store)).items[0]?.tools).toEqual(tools);
});

it("serves persisted Pi evidence on the files route", () => {
  const store = openStore();
  openScanWith(store);
  const contentHash = "b".repeat(64);
  const completed = group(contentHash);
  store.recordGroup("scan-1", {
    ...completed,
    scan: {
      ...completed.scan,
      piStatus: "checked",
      piReason: "laya-threshold",
      piSelectionReason: "laya-threshold",
    },
  });
  const payload = fetchFilesPayload(fullRouteContext(store));
  expect(payload.items[0]).toMatchObject({
    piStatus: "checked",
    piReason: "laya-threshold",
    piSelectionReason: "laya-threshold",
  });
  expect(payload.items[0]).not.toHaveProperty("layaAssessment");
});

it("loads file rows once per scan", () => {
  const store = openStore();
  openScanWith(store);
  store.recordGroup("scan-1", group("b".repeat(64)));
  const mutable = store as unknown as {
    consolidatedFiles: typeof store.consolidatedFiles;
  };
  const inner = mutable.consolidatedFiles.bind(store);
  const fileLoads = createStateCell(0);
  setField(mutable, "consolidatedFiles", (scanId: string) => {
    updateCell(fileLoads, (currentValue) => currentValue + 1);
    return inner(scanId);
  });
  const context = fullRouteContext(store);
  const payload = fetchScansPayload(context);
  expect(payload.scans).toHaveLength(1);
  expect(payload.scans[0]?.counts.files).toBe(1);
  expect(payload.scans[0]?.coverage.agw?.checked).toBe(1);
  expect(fileLoads.get()).toBe(1);
});

it("marks a running scan whose lease went stale", () => {
  const time = { now: 1000 };
  const store = openHistory(":memory:", { now: () => time.now });
  stores.push(store);
  const owner = store.acquireRun("scan-1", "dead-owner", STALE);
  if (owner === undefined) throw new Error("expected the run lease");
  openScanFenced(store, owner);
  updateField(time, "now", (currentValue) => currentValue + (STALE + 1));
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
