import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type {
  FileVerdict,
  Finding,
  GroupCompleted,
  PiCoverageSummary,
  PiFindingReview,
  PiReviewProvenance,
} from "@codescan/core";
import { openHistory } from "@codescan/history";
import { expect } from "vitest";

import {
  historyAt,
  makeHome,
  recordGroup,
  recordScan,
} from "../../../test-utils/ui-api/ui-export.fixture.js";
import { exportReport } from "../export.js";

export const seedLegacyLayaAssessment = (
  ...[dbPath, scanId, sha256, paths]: [
    dbPath: string,
    scanId: string,
    sha256: string,
    paths: readonly string[],
  ]
): void => {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT INTO laya_assessments
         (scan_id, group_sha256, paths_json, assessment_json)
       VALUES (?, ?, ?, ?)`,
    ).run(scanId, sha256, JSON.stringify(paths), JSON.stringify(layaAssessment));
  } finally {
    db.close();
  }
};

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

export function caseStep0013(store: import("@codescan/history").HistoryStore): void {
  recordScan(store, {
    id: "wide-provenance",
    excerpt: "masked",
    streams: ["agw", "pi"],
    piMode: "triage",
    summary: {
      durationMs: 30,
      usage: { piTokens: { input: 7, output: 3 }, piCalls: 1 },
      pi: {
        piCoverage,
        layaAssessments: [],
        piProvenance: { ...piProvenance, extra: "smuggled" },
      },
      timings: { totalWallMs: 30, layaCallMs: 0, piCallMs: 3 },
    },
  });
}

export async function caseStep0014(
  store: import("@codescan/history").HistoryStore,
  root: string,
): Promise<void> {
  recordGroup(
    store,
    "wide-provenance",
    "finding-wide-provenance",
    "wide-provenance.ts",
    "masked",
    "agw",
    undefined,
    { piStatus: "checked", piReason: "agw-oss-finding" },
  );
  await expect(exportReport("wide-provenance", join(root, "wide-export"))).rejects.toMatchObject({
    code: "export-metadata-invalid",
  });
}

function caseStep0011(
  store: import("@codescan/history").HistoryStore,
  coverage: {
    checked: number;
    eligible: number;
    selected: number;
    notSelected: number;
    errors: number;
    technicalSkipped: number;
    calls: number;
    mode: "triage";
    threshold: number;
  },
): void {
  recordScan(store, {
    id: "inconsistent-pi",
    excerpt: "masked",
    streams: ["agw", "pi"],
    piMode: "triage",
    summary: {
      durationMs: 30,
      usage: { piTokens: { input: 7, output: 3 }, piCalls: 1 },
      pi: { piCoverage: coverage, layaAssessments: [], piProvenance },
      timings: { totalWallMs: 30, layaCallMs: 0, piCallMs: 3 },
    },
  });
}

async function caseStep0012(
  store: import("@codescan/history").HistoryStore,
  root: string,
): Promise<void> {
  recordGroup(
    store,
    "inconsistent-pi",
    "finding-inconsistent-pi",
    "inconsistent-pi.ts",
    "masked",
    "agw",
    undefined,
    { piStatus: "checked", piReason: "full-mode" },
  );
  await expect(
    exportReport("inconsistent-pi", join(root, "inconsistent-pi-export")),
  ).rejects.toMatchObject({ code: "export-metadata-invalid" });
}

export function caseStep0003(
  store: import("@codescan/history").HistoryStore,
  scanId: string,
  metadata: { readonly piAttempts?: number },
): void {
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
}

export function caseStep0004(
  store: import("@codescan/history").HistoryStore,
  scanId: string,
): void {
  recordGroup(store, scanId, `finding-${scanId}`, `${scanId}.ts`, "masked", "agw", undefined, {
    piStatus: "checked",
    piReason: "agw-oss-finding",
    piSelectionReason: "agw-oss-finding",
  });
}

export const caseConst0001: {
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

export function splitStep0001(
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
): void {
  expect(summary.timings).not.toHaveProperty("layaCallMs");
  expect(findingsDocument).not.toHaveProperty("layaAssessments");
  expect(findingsDocument).toMatchObject({
    piCoverage,
    piProvenance,
    files: [
      {
        piStatus: "checked",
        piReason: "agw-oss-finding",
        piSelectionReason: "agw-oss-finding",
      },
    ],
    findings: [{ piReviews: [piReview] }],
  });
}

function splitStep0002(findingsDocument: {
  piCoverage: PiCoverageSummary;
  piProvenance: PiReviewProvenance | null;
}): void {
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
}

export interface SplitStep0003Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly scanId: string;
  readonly ref: { path: string; absPath: string; mode: number; sha256: string; sizeBytes: number };
  readonly pi: PiRowState;
}

export async function splitStep0005(dbPath: string, sha256: string, root: string): Promise<void> {
  seedLegacyLayaAssessment(dbPath, "disabled", sha256, ["disabled.ts"]);
  const outDir = join(root, "disabled-export");
  await exportReport("disabled", outDir);
  const findingsDocument = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
  };
  splitStep0002(findingsDocument);
}

export interface SplitStep0006Context {
  readonly dbPath: string;
  readonly scanId: "enabled";
  readonly sha256: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly pi: {
    piCoverage: import("@codescan/core").PiCoverageSummary;
    layaAssessments: {
      sha256: string;
      paths: string[];
      assessment: {
        status: "scored";
        ranges: {
          id: string;
          startOffset: number;
          endOffset: number;
          span: { startLine: number; endLine: number };
          scores: { personal: number; credentials: number; corporate: number; marker: number };
          inputTokens: number;
          model: string;
          modelRevision: string;
          questionVersion: string;
        }[];
        textChars: number;
        questionsVersion: string;
        model: string;
        servedModel: string;
        servedRepo: string;
        modelRevision: string;
        serviceVersion: string;
        contextTokenLimit: number;
      };
    }[];
    piProvenance: PiReviewProvenance;
  };
  readonly timings: { totalWallMs: number; layaCallMs: number; piCallMs: number };
  readonly root: string;
}

export interface SplitStep0007Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly scanId: "enabled";
  readonly sha256: string;
  readonly dbPath: string;
  readonly pi: {
    piCoverage: import("@codescan/core").PiCoverageSummary;
    layaAssessments: {
      sha256: string;
      paths: string[];
      assessment: {
        status: "scored";
        ranges: {
          id: string;
          startOffset: number;
          endOffset: number;
          span: { startLine: number; endLine: number };
          scores: { personal: number; credentials: number; corporate: number; marker: number };
          inputTokens: number;
          model: string;
          modelRevision: string;
          questionVersion: string;
        }[];
        textChars: number;
        questionsVersion: string;
        model: string;
        servedModel: string;
        servedRepo: string;
        modelRevision: string;
        serviceVersion: string;
        contextTokenLimit: number;
      };
    }[];
    piProvenance: PiReviewProvenance;
  };
  readonly timings: { totalWallMs: number; layaCallMs: number; piCallMs: number };
  readonly root: string;
}

export async function splitStep0008(): Promise<void> {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  recordScan(store, {
    id: "missing-pi",
    excerpt: "masked",
    streams: ["agw", "pi"],
    summary: {
      durationMs: 30,
      usage: { piTokens: { input: 0, output: 0 }, piCalls: 0 },
      timings: { totalWallMs: 30, layaCallMs: 0, piCallMs: 0 },
    },
  });
  await expect(exportReport("missing-pi", join(root, "missing-pi-export"))).rejects.toMatchObject({
    code: "export-metadata-invalid",
  });
}

export interface SplitStep0010Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly scanId: "enabled";
  readonly pi: {
    piCoverage: import("@codescan/core").PiCoverageSummary;
    layaAssessments: {
      sha256: string;
      paths: string[];
      assessment: {
        status: "scored";
        ranges: {
          id: string;
          startOffset: number;
          endOffset: number;
          span: { startLine: number; endLine: number };
          scores: { personal: number; credentials: number; corporate: number; marker: number };
          inputTokens: number;
          model: string;
          modelRevision: string;
          questionVersion: string;
        }[];
        textChars: number;
        questionsVersion: string;
        model: string;
        servedModel: string;
        servedRepo: string;
        modelRevision: string;
        serviceVersion: string;
        contextTokenLimit: number;
      };
    }[];
    piProvenance: PiReviewProvenance;
  };
  readonly timings: { totalWallMs: number; layaCallMs: number; piCallMs: number };
  readonly sha256: string;
  readonly dbPath: string;
  readonly root: string;
}

export interface SplitStep0013Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly sha256: string;
  readonly dbPath: string;
  readonly root: string;
}

export async function splitStep0017(): Promise<void> {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  const coverage = { ...piCoverage, checked: 0 } as Parameters<typeof caseStep0011>[1];
  caseStep0011(store, coverage);
  await caseStep0012(store, root);
}

export type SplitArray0001Type = readonly [
  string,
  (store: ReturnType<typeof openHistory>, scanId: string) => void,
][];
