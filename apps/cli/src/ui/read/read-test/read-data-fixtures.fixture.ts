import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type {
  DetectorId,
  Finding,
  GroupCompleted,
  PiCoverageCounts,
  PiReviewProvenance,
} from "@codescan/core";
import { fuseFindings } from "@codescan/core";
import type { GroupStreamStatus, HistoryFileRow, HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";

import { historicJevFingerprint, judgmentInputHash } from "../../../exit-code/judge-overlay.js";
import { SHA256_LENGTH } from "../../../test-utils/async-fixture/test-values.fixture.js";
import { requestSnapshot, roots, stores } from "../../../test-utils/ui-api/ui-read.fixture.js";

export type PiCoverageInput = PiCoverageCounts & {
  readonly mode: "triage";
  readonly threshold: number;
};

export interface DisabledPiEvidence {
  readonly piCoverage: {
    readonly eligible: number;
    readonly selected: number;
    readonly checked: number;
    readonly notSelected: number;
    readonly errors: number;
    readonly technicalSkipped: number;
    readonly calls: number;
    readonly mode: "triage";
    readonly threshold: number;
  };
  readonly layaAssessments: never[];
  readonly piProvenance: null;
}

export const openFileStore = (): {
  readonly store: HistoryStore;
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

const groupCoreOf = (contentHash: string): GroupCompleted["scan"]["group"] => ({
  canonical: {
    path: "src/a.ts",
    absPath: "/repo/src/a.ts",
    mode: 0o10_0644,
    sha256: contentHash,
    sizeBytes: 10,
  },
  members: [
    {
      path: "src/a.ts",
      absPath: "/repo/src/a.ts",
      mode: 0o10_0644,
      sha256: contentHash,
      sizeBytes: 10,
    },
  ],
  paths: ["src/a.ts"],
});

const scanForGroup = (contentHash: string): GroupCompleted["scan"] => ({
  group: groupCoreOf(contentHash),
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

export const group = (contentHash: string): GroupCompleted => ({
  sha256: contentHash,
  paths: ["src/a.ts"],
  scan: scanForGroup(contentHash),
  resumeKeys: [`${contentHash}|agw`, `${contentHash}|oss`],
});

export const openScanFenced = (store: HistoryStore, owner: string): void => {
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

export const openJevScan = (store: HistoryStore): void => {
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
};

export const recordJudgedGroup = (
  store: HistoryStore,
  dbPath: string,
  contentHash: string,
): void => {
  store.recordGroup("scan-1", group(contentHash));
  const base = fuseFindings(group(contentHash).scan.findings)[0];
  if (base === undefined) throw new Error("expected fused finding");
  seedHistoricalJudgment(
    dbPath,
    "scan-1",
    base.id,
    judgmentInputHash(base, new Map([["src/a.ts", contentHash]])),
  );
};

export const checkedOssFileRow = (): HistoryFileRow => ({
  path: "src/a.ts",
  sha256: "a".repeat(SHA256_LENGTH),
  verdict: "clean",
  skipReason: undefined,
  errorCode: undefined,
  streams: new Map<DetectorId, GroupStreamStatus>([["oss", "checked"]]),
});

export const failedOssFileRow = (checked: HistoryFileRow, errorCode: string): HistoryFileRow => ({
  ...checked,
  verdict: "error",
  errorCode,
  streams: new Map<DetectorId, GroupStreamStatus>([["oss", "error"]]),
});

export const piEvidenceFileRow = (): HistoryFileRow => ({
  path: "src/a.ts",
  sha256: "a".repeat(SHA256_LENGTH),
  verdict: "clean",
  skipReason: undefined,
  errorCode: undefined,
  streams: new Map<DetectorId, "checked">([["pi", "checked"]]),
  piStatus: "checked",
  piReason: "laya-threshold",
  piSelectionReason: "laya-threshold",
});

export const disabledPiEvidence = (coverage: PiCoverageInput): DisabledPiEvidence => ({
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
});

export const piSummary = (
  coverage: PiCoverageInput,
  provenance: PiReviewProvenance,
): { piCoverage: PiCoverageInput; layaAssessments: never[]; piProvenance: PiReviewProvenance } => ({
  piCoverage: coverage,
  layaAssessments: [],
  piProvenance: provenance,
});
