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
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cleanupFixtures,
  historyAt,
  makeHome,
  recordGroup,
  recordScan,
  testSha,
} from "../test-utils/ui-export.fixture.js";
import { exportReport } from "./export.js";

vi.mock("@codescan/report", async (importOriginal) =>
  (await import("../test-utils/ui-export-mocks.fixture.js")).reportMock(
    importOriginal,
  ),
);
vi.mock("../viewer-template.js", async () =>
  (
    await import("../test-utils/ui-export-mocks.fixture.js")
  ).viewerTemplateMock(),
);

/** The removed Laya stream no longer writes assessments; history written
 * before the removal still holds them, so seed a legacy row directly. */
const seedLegacyLayaAssessment = (
  dbPath: string,
  scanId: string,
  sha256: string,
  paths: readonly string[],
): void => {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT INTO laya_assessments
         (scan_id, group_sha256, paths_json, assessment_json)
       VALUES (?, ?, ?, ?)`,
    ).run(
      scanId,
      sha256,
      JSON.stringify(paths),
      JSON.stringify(layaAssessment),
    );
  } finally {
    db.close();
  }
};

/** A legacy Laya assessment as old history stored it (JSON only). */
const layaAssessment = {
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

const piProvenance: PiReviewProvenance = {
  providerId: "relay",
  modelId: "pi-model",
  modelRevision: "unknown",
  routeFingerprint: "route-9f4e",
  detectorVersion: "pi@1.0.0",
  contractVersion: "pi-review-v1",
};

const piCoverage: PiCoverageSummary = {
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

const piReview: PiFindingReview = {
  sourceId: "pi-0",
  findingId: "finding-enabled",
  sourceDetector: "agw",
  verdict: "confirm",
  reason: "supported",
  span: { startLine: 2, endLine: 2 },
  provenance: piProvenance,
};

type PiRowState = Pick<GroupCompleted["scan"], "piStatus" | "piReason">;

const EXCLUDED: PiRowState = {
  piStatus: "technical-skip",
  piReason: "file-excluded",
};

const SYMLINK_ROW: FileVerdict = {
  path: "link.ts",
  verdict: "skipped",
  reason: "symlink",
  findingIds: [],
};

/** A binary pseudo-group row as the core emits it: path-only, sha "". */
const recordPseudoGroup = (
  store: ReturnType<typeof openHistory>,
  scanId: string,
  pi: PiRowState,
): void => {
  const ref = {
    path: "blob.bin",
    absPath: "/repo/blob.bin",
    mode: 0o10_0644,
    sha256: "",
    sizeBytes: 0,
  };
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
const seedPiScan = (
  store: ReturnType<typeof openHistory>,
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
        ...(metadata.piAttempts === undefined
          ? {}
          : { piAttempts: metadata.piAttempts }),
      },
      pi: { piCoverage, layaAssessments: [], piProvenance },
      timings: { totalWallMs: 30, layaCallMs: 0, piCallMs: 3 },
    },
  });
  recordGroup(
    store,
    scanId,
    `finding-${scanId}`,
    `${scanId}.ts`,
    "masked",
    "agw",
    undefined,
    {
      piStatus: "checked",
      piReason: "agw-oss-finding",
      piSelectionReason: "agw-oss-finding",
    },
  );
};

afterEach(cleanupFixtures);

describe("exportReport", () => {
  it("preserves model invocation attempts separately from checked groups", async () => {
    const { root, dbPath } = await makeHome();
    seedPiScan(historyAt(dbPath), "attempts", { piAttempts: 3 });
    const outDir = join(root, "attempts-export");
    await exportReport("attempts", outDir);
    const usage = {
      piTokens: { input: 7, output: 3 },
      piCalls: 1,
      piAttempts: 3,
    };
    expect(
      JSON.parse(await readFile(join(outDir, "summary.json"), "utf8")),
    ).toMatchObject({ usage });
    const portable = historyAt(join(outDir, "findings.db"));
    expect(portable.getScan("attempts")?.summary).toMatchObject({ usage });
  });

  it("rebuilds Pi coverage, provenance, timings and per-file Pi evidence", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    const scanId = "enabled";
    const sha256 = testSha(`finding-${scanId}`);
    const timings = { totalWallMs: 12, layaCallMs: 4, piCallMs: 3 };
    const pi = {
      piCoverage,
      layaAssessments: [
        { sha256, paths: [`${scanId}.ts`], assessment: layaAssessment },
      ],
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
    recordGroup(
      store,
      scanId,
      `finding-${scanId}`,
      `${scanId}.ts`,
      "masked Pi reviewed finding",
      "agw",
      sha256,
      {
        piStatus: "checked",
        piReason: "agw-oss-finding",
        piSelectionReason: "agw-oss-finding",
        piReviews: [piReview],
      },
    );
    seedLegacyLayaAssessment(dbPath, scanId, sha256, [`${scanId}.ts`]);
    expect(store.getScan(scanId)?.summary).toMatchObject({ pi, timings });

    const outDir = join(root, "pi-export");
    await exportReport(scanId, outDir);
    const findingsDocument = JSON.parse(
      await readFile(join(outDir, "findings.json"), "utf8"),
    ) as {
      findings: readonly Finding[];
      files: readonly {
        piStatus?: string;
        piReason?: string;
        piSelectionReason?: string;
      }[];
      piCoverage: PiCoverageSummary;
      piProvenance: PiReviewProvenance | null;
    };
    const summary = JSON.parse(
      await readFile(join(outDir, "summary.json"), "utf8"),
    ) as {
      timings: { totalWallMs: number; piCallMs: number };
      piCoverage: PiCoverageSummary;
      piProvenance: PiReviewProvenance | null;
    };

    // The removed Laya stream leaves no trace in a new export: the stored
    // assessment row and the legacy call time are read but not re-emitted.
    expect(summary).toMatchObject({
      timings: { totalWallMs: 12, piCallMs: 3 },
      piCoverage,
      piProvenance,
    });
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
  });

  it("rejects a Pi-enabled scan with missing Pi evidence safely", async () => {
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

    await expect(
      exportReport("missing-pi", join(root, "missing-pi-export")),
    ).rejects.toMatchObject({ code: "export-metadata-invalid" });
  });

  it("rejects Pi coverage that disagrees with persisted per-file statuses", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    const coverage = { ...piCoverage, checked: 0 };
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
  });

  it("keeps read-phase exclusions out of the exported Pi counters", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    // spec dashboard-history-coverage: a binary pseudo-group and a symlink hold
    // technical-skip/file-excluded and join no Pi counter.
    seedPiScan(store, "excluded");
    recordPseudoGroup(store, "excluded", EXCLUDED);
    store.recordReadVerdicts("excluded", [{ ...SYMLINK_ROW, ...EXCLUDED }]);

    const outDir = join(root, "excluded-export");
    await exportReport("excluded", outDir);
    const summary = JSON.parse(
      await readFile(join(outDir, "summary.json"), "utf8"),
    ) as { piCoverage: PiCoverageSummary };

    expect(summary.piCoverage).toEqual(piCoverage);
  });

  it.each([
    [
      "a symlink row without a Pi state",
      (store: ReturnType<typeof openHistory>, scanId: string) =>
        store.recordReadVerdicts(scanId, [SYMLINK_ROW]),
    ],
    [
      "a pseudo-group marked not-selected",
      (store: ReturnType<typeof openHistory>, scanId: string) =>
        recordPseudoGroup(store, scanId, {
          piStatus: "not-selected",
          piReason: "pi-not-selected",
        }),
    ],
  ])("rejects a scan recorded before the fix with %s", async (_case, seed) => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    // Rows written before the rule are not rewritten; the export stays
    // closed for them (design D5).
    seedPiScan(store, "legacy");
    seed(store, "legacy");

    await expect(
      exportReport("legacy", join(root, "legacy-export")),
    ).rejects.toMatchObject({ code: "export-metadata-invalid" });
  });

  it("rejects persisted Pi provenance carrying unexpected keys", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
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

    await expect(
      exportReport("wide-provenance", join(root, "wide-export")),
    ).rejects.toMatchObject({ code: "export-metadata-invalid" });
  });

  it("fills only the zero Pi block for a disabled historical scan and drops the legacy Laya data", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    const sha256 = testSha("finding-disabled");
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
    recordGroup(
      store,
      "disabled",
      "finding-disabled",
      "disabled.ts",
      "masked Laya-only finding",
      "agw",
      sha256,
    );
    seedLegacyLayaAssessment(dbPath, "disabled", sha256, ["disabled.ts"]);

    const outDir = join(root, "disabled-export");
    await exportReport("disabled", outDir);
    const findingsDocument = JSON.parse(
      await readFile(join(outDir, "findings.json"), "utf8"),
    ) as {
      piCoverage: PiCoverageSummary;
      piProvenance: PiReviewProvenance | null;
    };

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
  });
});
