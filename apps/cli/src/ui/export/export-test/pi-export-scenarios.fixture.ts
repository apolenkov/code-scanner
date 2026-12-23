import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Finding, PiCoverageSummary, PiReviewProvenance } from "@codescan/core";
import type { HistoryStore } from "@codescan/history";
import { expect } from "vitest";

import {
  historyAt,
  makeHome,
  recordGroup,
  recordScan,
  testSha,
} from "../../../test-utils/ui-api/ui-export.fixture.js";
import { exportReport } from "../export.js";
import {
  assertDisabledPiBlock,
  assertPiExportSummary,
  EXCLUDED,
  layaAssessment,
  piCoverage,
  piProvenance,
  piReview,
  recordPseudoGroup,
  seedLegacyLayaAssessment,
  seedPiScan,
  SYMLINK_ROW,
} from "./pi-export-fixtures.fixture.js";

const SUMMARY_FILE = "summary.json";
const FINDING_REASON = "agw-oss-finding";
const INVALID_METADATA = { code: "export-metadata-invalid" };
const INCONSISTENT_ID = "inconsistent-pi";
const WIDE_ID = "wide-provenance";

interface ExportDocuments {
  readonly findingsDocument: {
    readonly findings: readonly Finding[];
    readonly files: readonly {
      readonly piStatus?: string;
      readonly piReason?: string;
      readonly piSelectionReason?: string;
    }[];
    readonly piCoverage: PiCoverageSummary;
    readonly piProvenance: PiReviewProvenance | null;
  };
  readonly summary: {
    readonly timings: { readonly totalWallMs: number; readonly piCallMs: number };
    readonly piCoverage: PiCoverageSummary;
    readonly piProvenance: PiReviewProvenance | null;
  };
}

const readExportDocuments = async (outDir: string): Promise<ExportDocuments> => {
  const findingsDocument = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    findings: readonly Finding[];
    files: readonly {
      piStatus?: string;
      piReason?: string;
      piSelectionReason?: string;
    }[];
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
  };
  const summary = JSON.parse(await readFile(join(outDir, SUMMARY_FILE), "utf8")) as {
    timings: { totalWallMs: number; piCallMs: number };
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
  };
  return { findingsDocument, summary };
};

interface EnabledPiFixture {
  readonly root: string;
  readonly dbPath: string;
  readonly store: HistoryStore;
  readonly scanId: string;
  readonly contentHash: string;
  readonly timings: {
    readonly totalWallMs: number;
    readonly layaCallMs: number;
    readonly piCallMs: number;
  };
  readonly pi: {
    readonly piCoverage: PiCoverageSummary;
    readonly layaAssessments: readonly {
      readonly sha256: string;
      readonly paths: readonly string[];
      readonly assessment: typeof layaAssessment;
    }[];
    readonly piProvenance: PiReviewProvenance;
  };
}

const createEnabledPiFixture = async (): Promise<EnabledPiFixture> => {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  const scanId = "enabled";
  const contentHash = testSha(`finding-${scanId}`);
  const timings = { totalWallMs: 12, layaCallMs: 4, piCallMs: 3 };
  const pi = {
    piCoverage,
    layaAssessments: [{ sha256: contentHash, paths: [`${scanId}.ts`], assessment: layaAssessment }],
    piProvenance,
  };
  recordScan(store, {
    id: scanId,
    excerpt: "masked Pi reviewed finding",
    streams: ["agw", "laya", "pi"],
    piMode: "triage",
    summary: {
      durationMs: 12,
      usage: { piTokens: { input: 7, output: 3 }, piCalls: 1 },
      pi,
      timings,
    },
  });
  return { root, dbPath, store, scanId, contentHash, timings, pi };
};

const attachEnabledPiFinding = (fixture: EnabledPiFixture): void => {
  const { dbPath, store, scanId, contentHash } = fixture;
  recordGroup(
    store,
    scanId,
    `finding-${scanId}`,
    `${scanId}.ts`,
    "masked Pi reviewed finding",
    "agw",
    contentHash,
    {
      piStatus: "checked",
      piReason: FINDING_REASON,
      piSelectionReason: FINDING_REASON,
      piReviews: [piReview],
    },
  );
  seedLegacyLayaAssessment({
    dbPath,
    scanId,
    contentHash,
    paths: [`${scanId}.ts`],
  });
};

export const exportModelAttempts = async (): Promise<void> => {
  const { root, dbPath } = await makeHome();
  seedPiScan(historyAt(dbPath), "attempts", { piAttempts: 3 });
  const outDir = join(root, "attempts-export");
  await exportReport("attempts", outDir);
  const usage = {
    piTokens: { input: 7, output: 3 },
    piCalls: 1,
    piAttempts: 3,
  };
  expect(JSON.parse(await readFile(join(outDir, SUMMARY_FILE), "utf8"))).toMatchObject({
    usage,
  });
  const portable = historyAt(join(outDir, "findings.db"));
  expect(portable.getScan("attempts")?.summary).toMatchObject({ usage });
};

export const exportRebuiltPiEvidence = async (): Promise<void> => {
  const fixture = await createEnabledPiFixture();
  const { root, store, scanId, pi, timings } = fixture;
  attachEnabledPiFinding(fixture);
  expect(store.getScan(scanId)?.summary).toMatchObject({ pi, timings });

  const outDir = join(root, "pi-export");
  await exportReport(scanId, outDir);
  const { findingsDocument, summary } = await readExportDocuments(outDir);

  // The removed Laya stream leaves no trace in a new export: the stored
  // assessment row and the legacy call time are read but not re-emitted.
  expect(summary).toMatchObject({
    timings: { totalWallMs: 12, piCallMs: 3 },
    piCoverage,
    piProvenance,
  });
  assertPiExportSummary(summary, findingsDocument);
};

export const exportMissingPiEvidenceRejected = async (): Promise<void> => {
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
  await expect(exportReport("missing-pi", join(root, "missing-pi-export"))).rejects.toMatchObject(
    INVALID_METADATA,
  );
};

export const exportInconsistentPiCoverageRejected = async (): Promise<void> => {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  const coverage = { ...piCoverage, checked: 0 };
  recordScan(store, {
    id: INCONSISTENT_ID,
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
  recordGroup(
    store,
    INCONSISTENT_ID,
    "finding-inconsistent-pi",
    "inconsistent-pi.ts",
    "masked",
    "agw",
    undefined,
    { piStatus: "checked", piReason: "full-mode" },
  );
  await expect(
    exportReport(INCONSISTENT_ID, join(root, "inconsistent-pi-export")),
  ).rejects.toMatchObject(INVALID_METADATA);
};

export const exportReadExclusionsPiCoverage = async (): Promise<void> => {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  // spec dashboard-history-coverage: a binary pseudo-group and a symlink hold
  // technical-skip/file-excluded and join no Pi counter.
  seedPiScan(store, "excluded");
  recordPseudoGroup(store, "excluded", EXCLUDED);
  store.recordReadVerdicts("excluded", [{ ...SYMLINK_ROW, ...EXCLUDED }]);
  const outDir = join(root, "excluded-export");
  await exportReport("excluded", outDir);
  const summary = JSON.parse(await readFile(join(outDir, SUMMARY_FILE), "utf8")) as {
    piCoverage: PiCoverageSummary;
  };
  expect(summary.piCoverage).toEqual(piCoverage);
};

export type LegacyPiValidationCase = readonly [
  label: string,
  seed: (store: HistoryStore, scanId: string) => void,
];

export const legacyPiValidationCases = (): readonly LegacyPiValidationCase[] => [
  [
    "a symlink row without a Pi state",
    (store: HistoryStore, scanId: string) => {
      store.recordReadVerdicts(scanId, [SYMLINK_ROW]);
    },
  ],
  [
    "a pseudo-group marked not-selected",
    (store: HistoryStore, scanId: string) => {
      recordPseudoGroup(store, scanId, {
        piStatus: "not-selected",
        piReason: "pi-not-selected",
      });
    },
  ],
];

export const exportLegacyPiScanRejected = async (
  seed: (store: HistoryStore, scanId: string) => void,
): Promise<void> => {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  // Rows written before the rule are not rewritten; the export stays
  // closed for them (design D5).
  seedPiScan(store, "legacy");
  seed(store, "legacy");
  await expect(exportReport("legacy", join(root, "legacy-export"))).rejects.toMatchObject(
    INVALID_METADATA,
  );
};

const recordWideProvenanceScan = (store: HistoryStore): void => {
  recordScan(store, {
    id: WIDE_ID,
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
  recordGroup(
    store,
    WIDE_ID,
    "finding-wide-provenance",
    "wide-provenance.ts",
    "masked",
    "agw",
    undefined,
    { piStatus: "checked", piReason: FINDING_REASON },
  );
};

export const exportWidePiProvenanceRejected = async (): Promise<void> => {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  recordWideProvenanceScan(store);
  await expect(exportReport(WIDE_ID, join(root, "wide-export"))).rejects.toMatchObject(
    INVALID_METADATA,
  );
};

const recordDisabledFinding = (input: {
  readonly store: HistoryStore;
  readonly dbPath: string;
  readonly contentHash: string;
}): void => {
  const { store, dbPath, contentHash } = input;
  recordGroup(
    store,
    "disabled",
    "finding-disabled",
    "disabled.ts",
    "masked Laya-only finding",
    "agw",
    contentHash,
  );
  seedLegacyLayaAssessment({
    dbPath,
    scanId: "disabled",
    contentHash,
    paths: ["disabled.ts"],
  });
};

const seedDisabledLayaScan = (input: {
  readonly store: HistoryStore;
  readonly dbPath: string;
}): void => {
  const { store, dbPath } = input;
  const contentHash = testSha("finding-disabled");
  recordScan(store, {
    id: "disabled",
    excerpt: "masked Laya-only finding",
    streams: ["agw", "laya"],
    summary: {
      durationMs: 30,
      usage: { piTokens: { input: 0, output: 0 }, piCalls: 0 },
      timings: { totalWallMs: 30, layaCallMs: 4, piCallMs: 0 },
    },
  });
  recordDisabledFinding({ store, dbPath, contentHash });
};

export const exportDisabledHistoricalScan = async (): Promise<void> => {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  seedDisabledLayaScan({ store, dbPath });
  const outDir = join(root, "disabled-export");
  await exportReport("disabled", outDir);
  const { findingsDocument } = await readExportDocuments(outDir);
  assertDisabledPiBlock(findingsDocument);
};
