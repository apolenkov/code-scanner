import { DatabaseSync } from "node:sqlite";

import type {
  FileVerdict,
  Finding,
  GroupCompleted,
  PiCoverageSummary,
  PiFindingReview,
  PiReviewProvenance,
} from "@codescan/core";
import type { HistoryStore } from "@codescan/history";
import { expect } from "vitest";

import { recordGroup, recordScan } from "../../../test-utils/ui-api/ui-export.fixture.js";

const FINDING_REASON = "agw-oss-finding";

/** The removed Laya stream no longer writes assessments; history written
 * before the removal still holds them, so seed a legacy row directly. */
export const seedLegacyLayaAssessment = (input: {
  readonly dbPath: string;
  readonly scanId: string;
  readonly contentHash: string;
  readonly paths: readonly string[];
}): void => {
  const { dbPath, scanId, contentHash, paths } = input;
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT INTO laya_assessments
         (scan_id, group_sha256, paths_json, assessment_json)
       VALUES (?, ?, ?, ?)`,
    ).run(scanId, contentHash, JSON.stringify(paths), JSON.stringify(layaAssessment));
  } finally {
    db.close();
  }
};

/** A legacy Laya assessment as old history stored it (JSON only). */
export const layaAssessment = {
  status: "scored" as const,
  ranges: [
    {
      id: "0:7",
      startOffset: 0,
      endOffset: 7,
      span: { startLine: 1, endLine: 1 },
      scores: { personal: 0.1, credentials: 0.2, corporate: 0.3, marker: 0.4 },
      inputTokens: 64,
      model: "multilingual",
      modelRevision: "laya-revision-1",
      questionVersion: "laya-questions-2",
    },
  ],
  textChars: 7,
  questionsVersion: "laya-questions-2",
  model: "multilingual",
  servedModel: "multilingual",
  servedRepo: "convaiinnovations/laya/multilingual",
  modelRevision: "laya-revision-1",
  serviceVersion: "0.3.20",
  contextTokenLimit: 1024,
};

export const piProvenance: PiReviewProvenance = {
  providerId: "relay",
  modelId: "pi-model",
  modelRevision: "unknown",
  routeFingerprint: "route-9f4e",
  detectorVersion: "pi@1.0.0",
  contractVersion: "pi-review-v1",
};

export const piCoverage: PiCoverageSummary = {
  mode: "triage",
  threshold: 0.42,
  eligible: 1,
  selected: 1,
  checked: 1,
  notSelected: 0,
  errors: 0,
  technicalSkipped: 0,
  calls: 1,
};

export const piReview: PiFindingReview = {
  sourceId: "pi-0",
  findingId: "finding-enabled",
  sourceDetector: "agw",
  verdict: "confirm",
  reason: "supported",
  span: { startLine: 2, endLine: 2 },
  provenance: piProvenance,
};

export type PiRowState = Pick<GroupCompleted["scan"], "piStatus" | "piReason">;

export const EXCLUDED: PiRowState = {
  piStatus: "technical-skip",
  piReason: "file-excluded",
};

export const SYMLINK_ROW: FileVerdict = {
  path: "link.ts",
  verdict: "skipped",
  reason: "symlink",
  findingIds: [],
};

/** A binary pseudo-group row as the core emits it: path-only, sha "". */
const binaryGroupRef: {
  path: string;
  absPath: string;
  mode: number;
  sha256: string;
  sizeBytes: number;
} = {
  path: "blob.bin",
  absPath: "/repo/blob.bin",
  mode: 0o10_0644,
  sha256: "",
  sizeBytes: 0,
};

export const recordPseudoGroup = (store: HistoryStore, scanId: string, pi: PiRowState): void => {
  const ref = binaryGroupRef;
  store.recordGroup(scanId, {
    sha256: "",
    paths: [ref.path],
    resumeKeys: [],
    scan: {
      group: {
        canonical: ref,
        members: [ref],
        paths: [ref.path],
        skippedReason: "binary",
      },
      findings: [],
      errorCode: undefined,
      diagnostics: [],
      usageByDetector: new Map(),
      piCalled: false,
      perStream: new Map(),
      ...pi,
    },
  });
};

/** A completed triage Pi scan with one content file checked by Pi. */
export const seedPiScan = (
  store: HistoryStore,
  scanId: string,
  metadata: { readonly piAttempts?: number } = {},
): void => {
  recordScan(store, {
    id: scanId,
    excerpt: "masked",
    streams: ["agw", "pi"],
    piMode: "triage",
    summary: {
      durationMs: 30,
      usage: {
        piTokens: { input: 7, output: 3 },
        piCalls: 1,
        ...(metadata.piAttempts === undefined ? {} : { piAttempts: metadata.piAttempts }),
      },
      pi: { piCoverage, layaAssessments: [], piProvenance },
      timings: { totalWallMs: 30, layaCallMs: 0, piCallMs: 3 },
    },
  });
  recordGroup(store, scanId, `finding-${scanId}`, `${scanId}.ts`, "masked", "agw", undefined, {
    piStatus: "checked",
    piReason: FINDING_REASON,
    piSelectionReason: FINDING_REASON,
  });
};

export const assertPiExportSummary = (
  summary: {
    timings: { totalWallMs: number; piCallMs: number };
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
  },
  findingsDocument: {
    findings: readonly Finding[];
    files: readonly { piStatus?: string; piReason?: string; piSelectionReason?: string }[];
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
  },
): void => {
  expect(summary.timings).not.toHaveProperty("layaCallMs");
  expect(findingsDocument).not.toHaveProperty("layaAssessments");
  expect(findingsDocument).toMatchObject({
    piCoverage,
    piProvenance,
    files: [
      {
        piStatus: "checked",
        piReason: FINDING_REASON,
        piSelectionReason: FINDING_REASON,
      },
    ],
    findings: [{ piReviews: [piReview] }],
  });
};

export const assertDisabledPiBlock = (findingsDocument: {
  piCoverage: PiCoverageSummary;
  piProvenance: PiReviewProvenance | null;
}): void => {
  expect(findingsDocument).not.toHaveProperty("layaAssessments");
  expect(findingsDocument).toMatchObject({
    piCoverage: {
      mode: "full",
      eligible: 0,
      selected: 0,
      checked: 0,
      notSelected: 0,
      errors: 0,
      technicalSkipped: 0,
      calls: 0,
    },
    piProvenance: null,
  });
};
