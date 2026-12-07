import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

import type {
  DetectorId,
  FileVerdict,
  Finding,
  GroupCompleted,
  PiCoverageSummary,
  PiFindingReview,
  PiGateSummary,
  PiReviewProvenance,
} from "@codescan/core";
import { defaultHistoryPath, openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { historicJevFingerprint, judgmentInputHash } from "./judge-overlay.js";
import { exportReport } from "./ui-export.js";

const reportControl = vi.hoisted(() => ({ failAfterWrite: false }));

vi.mock("@codescan/report", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@codescan/report")>();
  return {
    ...actual,
    writeReport: async (...args: Parameters<typeof actual.writeReport>) => {
      const paths = await actual.writeReport(...args);
      if (reportControl.failAfterWrite) {
        throw new Error("forced report writer failure");
      }
      return paths;
    },
  };
});

vi.mock("./viewer-template.js", () => ({
  loadHtmlTemplate: () => Promise.resolve("<script>__REPORT_JSON__</script>"),
}));

const roots: string[] = [];
const stores: ReturnType<typeof openHistory>[] = [];

afterEach(() => {
  reportControl.failAfterWrite = false;
  vi.unstubAllEnvs();
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

const makeHome = async (): Promise<{ root: string; dbPath: string }> => {
  const root = mkdtempSync(join(tmpdir(), "code-scanner-export-test-"));
  roots.push(root);
  const home = join(root, "home");
  await mkdir(home, { recursive: true, mode: 0o700 });
  vi.stubEnv("HOME", home);
  return { root, dbPath: defaultHistoryPath() };
};

const historyAt = (dbPath: string): ReturnType<typeof openHistory> => {
  const store = openHistory(dbPath);
  stores.push(store);
  return store;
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

const testFinding = (id: string, path: string, excerpt: string): Finding => ({
  id,
  paths: [path],
  kind: "person-name",
  detectors: ["agw"],
  severity: "high",
  span: { startLine: 2, endLine: 2 },
  excerpt,
  confidence: "high",
  detectorVersion: "agw@1.0.0",
});

const testSha = (value: string): string =>
  Buffer.from(value).toString("hex").padEnd(64, "0").slice(0, 64);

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

const recordGroup = (
  store: ReturnType<typeof openHistory>,
  scanId: string,
  id: string,
  path: string,
  excerpt: string,
  detector: DetectorId = "agw",
  contentSha?: string,
  evidence: {
    readonly piStatus?: GroupCompleted["scan"]["piStatus"];
    readonly piReason?: GroupCompleted["scan"]["piReason"];
    readonly piSelectionReason?: GroupCompleted["scan"]["piSelectionReason"];
    readonly piReviews?: readonly PiFindingReview[];
  } = {},
): void => {
  const sha256 = contentSha ?? testSha(id);
  const group: GroupCompleted = {
    sha256,
    paths: [path],
    scan: {
      group: {
        canonical: {
          path,
          absPath: `/repo/${path}`,
          mode: 0o10_0644,
          sha256,
          sizeBytes: 10,
        },
        members: [
          {
            path,
            absPath: `/repo/${path}`,
            mode: 0o10_0644,
            sha256,
            sizeBytes: 10,
          },
        ],
        paths: [path],
      },
      findings: [
        {
          ...testFinding(id, path, excerpt),
          detectors: [detector],
          detectorVersion: `${detector}@1.0.0`,
          ...(evidence.piReviews === undefined
            ? {}
            : { piReviews: evidence.piReviews }),
        },
      ],
      errorCode: undefined,
      diagnostics: [],
      usageByDetector: new Map(),
      piCalled: evidence.piStatus === "checked",
      ...(evidence.piStatus === undefined
        ? {}
        : { piStatus: evidence.piStatus }),
      ...(evidence.piReason === undefined
        ? {}
        : { piReason: evidence.piReason }),
      ...(evidence.piSelectionReason === undefined
        ? {}
        : { piSelectionReason: evidence.piSelectionReason }),
      perStream: new Map<DetectorId, "checked">([
        [detector, "checked"],
        ...(evidence.piStatus === "checked"
          ? ([["pi", "checked"]] as const)
          : []),
      ]),
    },
    resumeKeys: [`${sha256}|${detector}`],
  };
  store.recordGroup(scanId, group);
};

const recordScan = (
  store: ReturnType<typeof openHistory>,
  input: {
    readonly id: string;
    readonly excerpt: string;
    readonly reveal?: boolean;
    readonly judge?: "jev" | "off";
    readonly summary?: unknown;
    readonly detail?: unknown;
    readonly streams?: readonly DetectorId[];
    readonly piMode?: "full" | "triage";
  },
): void => {
  const streams = input.streams ?? ["agw"];
  store.openScan({
    id: input.id,
    targetDir: "/repo",
    headSha: "head-1",
    streams,
    configHash: "config-hash",
    reveal: input.reveal ?? false,
    total: 1,
    startedAt: 1000,
    request: {
      v: 1,
      streams,
      ...(input.piMode === undefined ? {} : { piMode: input.piMode }),
      judge: input.judge ?? "off",
      maxFileBytes: 1_048_576,
      inputHashes: {
        internalDomains: "domain-hash",
        roster: "roster-hash",
        customSpecs: "custom-hash",
      },
      detectors: [
        ...streams.map((stream) => `${stream}@1.0.0`),
        ...(input.judge === "jev" ? [historicJevFingerprint()] : []),
      ],
    },
  });
  recordGroup(
    store,
    input.id,
    `finding-${input.id}`,
    `${input.id}.ts`,
    input.excerpt,
  );
  store.finishScan(
    input.id,
    "completed",
    input.summary ?? {
      durationMs: 30,
      usage: { piTokens: { input: 0, output: 0 }, piCalls: 0 },
      timings: { totalWallMs: 30, layaCallMs: 0, piCallMs: 0 },
    },
    1030,
    { runDetail: input.detail },
  );
};

const artifactBytes = async (outDir: string): Promise<readonly Buffer[]> =>
  Promise.all(
    [
      "index.html",
      "findings.json",
      "summary.json",
      "remediation-plan.md",
      "findings.sarif",
      "findings.db",
    ].map((name) => readFile(join(outDir, name))),
  );

const openOutputDb = (outDir: string): DatabaseSync =>
  new DatabaseSync(join(outDir, "findings.db"), { readOnly: true });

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
  metadata: {
    readonly piAttempts?: number;
    readonly piGate?: PiGateSummary;
  } = {},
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
      ...(metadata.piGate === undefined ? {} : { piGate: metadata.piGate }),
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

describe("exportReport", () => {
  it("preserves classifier gate status and usage in both summary artifacts", async () => {
    const { root, dbPath } = await makeHome();
    const piGate: PiGateSummary = {
      status: {
        enabled: true,
        reason: "enabled",
        model: "synthetic-gate",
        revision: "synthetic-revision",
        threshold: 0.7,
      },
      usage: { calls: 1, input: 12, output: 2 },
    };
    seedPiScan(historyAt(dbPath), "gate", { piGate });
    const outDir = join(root, "gate-export");
    await exportReport("gate", outDir);
    expect(
      JSON.parse(await readFile(join(outDir, "summary.json"), "utf8")),
    ).toMatchObject({ piGate });
    const portable = historyAt(join(outDir, "findings.db"));
    expect(portable.getScan("gate")?.summary).toMatchObject({ piGate });
  });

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
    // spec dashboard-history: a binary pseudo-group and a symlink hold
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

  it("publishes only the selected scan and removes arbitrary JSON from all six artifacts", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    const selectedSummarySecret = "SELECTED_SUMMARY_SECRET_SENTINEL";
    const selectedDetailSecret = "SELECTED_DETAIL_SECRET_SENTINEL";
    const otherScanSecret = "OTHER_SCAN_SECRET_SENTINEL";
    recordScan(store, {
      id: "selected",
      excerpt: "masked finding excerpt",
      summary: {
        durationMs: 30,
        usage: { piTokens: { input: 0, output: 0 }, piCalls: 0 },
        timings: { totalWallMs: 30, layaCallMs: 0, piCallMs: 0 },
        arbitrary: selectedSummarySecret,
      },
      detail: { arbitrary: selectedDetailSecret },
    });
    recordScan(store, {
      id: "other",
      excerpt: otherScanSecret,
      summary: { arbitrary: otherScanSecret },
      detail: { arbitrary: otherScanSecret },
    });

    const outDir = join(root, "portable");
    expect(await exportReport("selected", outDir)).toBe(outDir);

    const documents = await artifactBytes(outDir);
    for (const secret of [
      selectedSummarySecret,
      selectedDetailSecret,
      otherScanSecret,
    ]) {
      for (const bytes of documents) {
        expect(bytes.includes(Buffer.from(secret))).toBe(false);
      }
    }
    expect((await readdir(outDir)).sort()).toEqual([
      "findings.db",
      "findings.json",
      "findings.sarif",
      "fix-request.md",
      "index.html",
      "remediation-plan.md",
      "summary.json",
    ]);
    expect((await stat(outDir)).mode & 0o777).toBe(0o700);
    for (const name of (await readdir(outDir)).filter(
      (file) => file !== "findings.db",
    )) {
      expect((await stat(join(outDir, name))).mode & 0o777).toBe(0o600);
    }
    expect((await stat(join(outDir, "findings.db"))).mode & 0o777).toBe(0o600);
    expect(existsSync(join(outDir, "findings.db-wal"))).toBe(false);
    expect(existsSync(join(outDir, "findings.db-shm"))).toBe(false);

    const portable = openOutputDb(outDir);
    try {
      expect(
        portable
          .prepare("SELECT id FROM scans")
          .all()
          .map((row) => row.id),
      ).toEqual(["selected"]);
      expect(
        portable.prepare("SELECT detail_json FROM scan_runs").all(),
      ).toEqual([{ detail_json: null }]);
      expect(portable.prepare("SELECT * FROM run_lock").all()).toEqual([]);
      expect(portable.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      for (const table of ["files", "findings", "groups_done", "scan_runs"]) {
        expect(
          portable.prepare(`SELECT DISTINCT scan_id FROM ${table}`).all(),
        ).toEqual([{ scan_id: "selected" }]);
      }
      expect(portable.prepare("SELECT * FROM judgments").all()).toEqual([]);
      expect(
        portable
          .prepare("SELECT summary_json FROM scans WHERE id = 'selected'")
          .get()?.summary_json,
      ).toContain('"counts"');
    } finally {
      portable.close();
    }
    const findings = JSON.parse(
      await readFile(join(outDir, "findings.json"), "utf8"),
    ) as { findings: readonly Finding[]; files: readonly { path: string }[] };
    const summary = JSON.parse(
      await readFile(join(outDir, "summary.json"), "utf8"),
    ) as { counts: { files: number; findings: number } };
    expect(findings.findings.map((finding) => finding.id)).toEqual([
      "finding-selected",
    ]);
    expect(summary.counts).toMatchObject({ files: 1, findings: 1 });
    expect(findings.files.map((file) => file.path)).toEqual(["selected.ts"]);
  });

  it("links file verdicts to fused finding identifiers", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    recordScan(store, { id: "merged", excerpt: "masked name" });
    const path = "merged.ts";
    const sha = "finding-merged".padEnd(64, "a").slice(0, 64);
    recordGroup(store, "merged", "second-id", path, "masked name", "oss", sha);

    const outDir = join(root, "merged-report");
    await exportReport("merged", outDir);
    const payload = JSON.parse(
      await readFile(join(outDir, "findings.json"), "utf8"),
    ) as {
      findings: readonly Finding[];
      files: readonly { findingIds: readonly string[] }[];
    };
    expect(payload.findings).toHaveLength(1);
    expect(payload.files[0]?.findingIds).toEqual([payload.findings[0]?.id]);
  });

  it("exports the same current finding with a matching judgment overlay", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    recordScan(store, {
      id: "judged",
      excerpt: "masked finding excerpt",
      judge: "jev",
    });
    const base = store.consolidatedFindings("judged")[0];
    const file = store.consolidatedFiles("judged")[0];
    if (base === undefined || file === undefined) {
      throw new Error("expected a stored finding and file");
    }
    seedHistoricalJudgment(
      dbPath,
      "judged",
      base.id,
      judgmentInputHash(base, new Map([[file.path, file.sha256]])),
    );

    const outDir = join(root, "judged-export");
    await exportReport("judged", outDir);
    const payload = JSON.parse(
      await readFile(join(outDir, "findings.json"), "utf8"),
    ) as { findings: readonly Finding[] };
    const summary = JSON.parse(
      await readFile(join(outDir, "summary.json"), "utf8"),
    ) as {
      detectorVersions: readonly string[];
      counts: { bySeverity: Readonly<Record<string, number>> };
    };
    expect(payload.findings).toMatchObject([
      { confidence: "low", severity: "low" },
    ]);
    expect(summary.counts.bySeverity).toEqual({ low: 1 });
    expect(summary.detectorVersions).toEqual(["agw@1.0.0"]);
  });

  it("exports from an explicitly configured history database", async () => {
    const { root, dbPath } = await makeHome();
    const historyPath = join(root, "isolated", "history.db");
    const store = historyAt(historyPath);
    recordScan(store, {
      id: "isolated",
      excerpt: "isolated masked finding",
    });

    const outDir = join(root, "isolated-export");
    await exportReport("isolated", outDir, { historyPath });
    const payload = JSON.parse(
      await readFile(join(outDir, "findings.json"), "utf8"),
    ) as { findings: readonly Finding[] };
    expect(payload.findings.map((finding) => finding.id)).toEqual([
      "finding-isolated",
    ]);
    expect(existsSync(dbPath)).toBe(false);
  });

  it("names the mask shape the stored excerpts show in the exported fix request", async () => {
    const { root } = await makeHome();
    const store = historyAt(join(root, "history.db"));
    recordScan(store, { id: "narrow", excerpt: "… [24]" });
    recordScan(store, { id: "usual", excerpt: "ab…yz [24]" });

    const shapeOf = async (id: string): Promise<string | undefined> => {
      const outDir = join(root, `export-${id}`);
      await exportReport(id, outDir, { historyPath: join(root, "history.db") });
      return (await readFile(join(outDir, "fix-request.md"), "utf8"))
        .split("\n")
        .find((line) => line.startsWith("- Excerpts are masked"));
    };
    // The history stores no width: the request reads it off the excerpts.
    expect(await shapeOf("narrow")).toContain("(`… [N]`)");
    expect(await shapeOf("usual")).toContain("(`ab…yz [N]`)");
  });

  it("strips reveal excerpts even when an older database contains plaintext", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    const revealSecret = "REVEAL_PLAINTEXT_SENTINEL";
    recordScan(store, {
      id: "reveal",
      excerpt: "redacted by history store",
      reveal: true,
    });
    const raw = new DatabaseSync(dbPath);
    raw
      .prepare("UPDATE findings SET excerpt_masked = ? WHERE scan_id = ?")
      .run(revealSecret, "reveal");
    raw.close();

    const outDir = join(root, "reveal-export");
    await exportReport("reveal", outDir);
    for (const bytes of await artifactBytes(outDir)) {
      expect(bytes.includes(Buffer.from(revealSecret))).toBe(false);
    }
    expect(
      JSON.parse(await readFile(join(outDir, "summary.json"), "utf8")),
    ).toMatchObject({ reveal: true, excerptMode: "not-stored" });
    const findingsDocument = JSON.parse(
      await readFile(join(outDir, "findings.json"), "utf8"),
    ) as { findings: readonly { excerpt: string }[] };
    expect(findingsDocument.findings[0]?.excerpt).toBe("…");
  });

  it("strips userinfo, query and fragment from an older stored gate address", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    recordScan(store, { id: "gate", excerpt: "masked" });
    const raw = new DatabaseSync(dbPath);
    const stored = raw
      .prepare("SELECT request_json FROM scans WHERE id = ?")
      .get("gate")?.request_json;
    const request = JSON.parse(String(stored)) as Record<string, unknown>;
    const withSecret = JSON.stringify({
      ...request,
      piGate: {
        url: "http://mock:GATE_PASS@127.0.0.1:8009/v1?token=GATE_TOKEN#GATE_FRAG",
        model: "m",
        threshold: 0.2,
        questionsVersion: "q1",
        timeoutMs: 1000,
      },
    });
    raw
      .prepare("UPDATE scans SET request_json = ? WHERE id = ?")
      .run(withSecret, "gate");

    const outDir = join(root, "gate-export");
    await exportReport("gate", outDir);

    const portable = openOutputDb(outDir);
    try {
      const exported = String(
        portable.prepare("SELECT request_json FROM scans").get()?.request_json,
      );
      for (const secret of ["GATE_PASS", "GATE_TOKEN", "GATE_FRAG", "mock"]) {
        expect(exported, secret).not.toContain(secret);
      }
      expect(
        (JSON.parse(exported) as { piGate: { url: string } }).piGate.url,
      ).toBe("http://127.0.0.1:8009/v1");
    } finally {
      portable.close();
    }
    // The source row keeps the stored address: the resume fingerprint reads it.
    expect(
      raw.prepare("SELECT request_json FROM scans WHERE id = ?").get("gate")
        ?.request_json,
    ).toBe(withSecret);
    raw.close();
  });

  it("rejects invalid usage metadata without publishing an export", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    recordScan(store, {
      id: "invalid-usage",
      excerpt: "masked",
      summary: {
        durationMs: -1,
        usage: { piTokens: { input: 7, output: "hidden" }, piCalls: 2 },
        arbitrary: "INVALID_USAGE_SENTINEL",
      },
    });
    const outDir = join(root, "invalid-export");

    await expect(exportReport("invalid-usage", outDir)).rejects.toMatchObject({
      code: "export-metadata-invalid",
    });

    expect(existsSync(outDir)).toBe(false);
    expect((await readdir(root)).sort()).toEqual(["home"]);
  });

  it("removes staging output if report generation fails after writing files", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    recordScan(store, { id: "failure", excerpt: "masked" });
    reportControl.failAfterWrite = true;
    const outDir = join(root, "failed-export");

    await expect(exportReport("failure", outDir)).rejects.toThrow(
      "forced report writer failure",
    );

    expect(existsSync(outDir)).toBe(false);
    expect((await readdir(root)).sort()).toEqual(["home"]);
  });

  it("uses one backup snapshot while another process writes groups A and B", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    recordScan(store, { id: "concurrent", excerpt: "base" });
    store.close();
    stores.pop();
    const raw = new DatabaseSync(dbPath);
    expect(raw.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");
    // Padding forces backup() to yield while it copies multiple SQLite pages.
    raw
      .prepare("UPDATE scan_runs SET detail_json = ? WHERE scan_id = ?")
      .run(
        JSON.stringify({ padding: "p".repeat(24 * 1024 * 1024) }),
        "concurrent",
      );
    raw.close();

    const script = String.raw`
      import { DatabaseSync } from "node:sqlite";
      import { createInterface } from "node:readline";
      const db = new DatabaseSync(${JSON.stringify(dbPath)});
      const input = createInterface({ input: process.stdin });
      const writeGroup = (suffix) => {
        const path = suffix + ".ts";
        const sha = suffix.repeat(64).slice(0, 64);
        db.prepare("INSERT INTO files (scan_id,path,sha256,verdict,skip_reason,streams_json,error_code) VALUES (?, ?, ?, 'flagged', NULL, '{\"agw\":\"checked\"}', NULL)").run("concurrent", path, sha);
        db.prepare("INSERT INTO findings (scan_id,finding_id,kind,severity,detector_ids_json,paths_json,excerpt_masked,span_json,confidence,detector_version,group_sha256) VALUES (?, ?, 'person-name', 'high', '[\"agw\"]', ?, 'masked', NULL, 'high', 'agw@1.0.0', ?)").run("concurrent", "finding-" + suffix, JSON.stringify([path]), sha);
        db.prepare("INSERT INTO groups_done (scan_id,resume_key,run_id) VALUES (?, ?, NULL)").run("concurrent", sha + "|agw");
      };
      process.stdout.write("READY\n");
      for await (const line of input) {
        if (line !== "write") continue;
        db.exec("BEGIN IMMEDIATE");
        writeGroup("A");
        process.stdout.write("A\n");
        await new Promise((resolve) => setTimeout(resolve, 25));
        writeGroup("B");
        db.exec("COMMIT");
        process.stdout.write("B\n");
        break;
      }
      db.close();
      input.close();
    `;
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    const errors: string[] = [];
    child.stderr.on("data", (chunk: Buffer) =>
      errors.push(chunk.toString("utf8")),
    );
    const lines = createInterface({ input: child.stdout });
    const output = new Set<string>();
    const waiters = new Map<string, (() => void)[]>();
    lines.on("line", (line) => {
      output.add(line);
      for (const resume of waiters.get(line) ?? []) {
        resume();
      }
      waiters.delete(line);
    });
    const childExit = once(child, "exit");
    const waitForLine = (line: string): Promise<void> =>
      output.has(line)
        ? Promise.resolve()
        : Promise.race([
            new Promise<void>((resolve) => {
              waiters.set(line, [...(waiters.get(line) ?? []), resolve]);
            }),
            childExit.then(([code, signal]) => {
              throw new Error(
                `writer exited before ${line}: ${String(code)}/${String(signal)} ${errors.join("")}`,
              );
            }),
          ]);
    await waitForLine("READY");
    const outDir = join(root, "concurrent-export");
    child.stdin.end("write\n");
    await waitForLine("A");
    const exporting = exportReport("concurrent", outDir);
    await Promise.all([waitForLine("B"), exporting]);
    await childExit;
    lines.close();

    const report = JSON.parse(
      await readFile(join(outDir, "findings.json"), "utf8"),
    ) as { findings: readonly Finding[]; files: readonly { path: string }[] };
    const summary = JSON.parse(
      await readFile(join(outDir, "summary.json"), "utf8"),
    ) as { counts: { files: number; findings: number } };
    const exportedPaths = new Set(report.files.map((file) => file.path));
    expect(exportedPaths.has("A.ts")).toBe(exportedPaths.has("B.ts"));
    expect(exportedPaths.has("concurrent.ts")).toBe(true);
    const portable = openOutputDb(outDir);
    try {
      const dbPaths = portable
        .prepare("SELECT path FROM files ORDER BY path")
        .all()
        .map((row) => row.path);
      expect(dbPaths).toEqual(report.files.map((file) => file.path).sort());
      expect(summary.counts).toEqual({
        files: report.files.length,
        findings: report.findings.length,
        byVerdict: { flagged: report.files.length },
        byKind: { "person-name": report.findings.length },
        bySeverity: { high: report.findings.length },
      });
      expect(report.findings.map((finding) => finding.id).sort()).toEqual(
        portable
          .prepare("SELECT finding_id FROM findings ORDER BY finding_id")
          .all()
          .map((row) => row.finding_id)
          .sort(),
      );
    } finally {
      portable.close();
    }
  });
});

describe("portable findings.db schema", () => {
  it("exports the selected scan without runtime queue receipts or pending requests", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    recordScan(store, { id: "selected", excerpt: "masked finding excerpt" });
    store.scanQueue.enqueue({
      ticketId: "synthetic-pending",
      enqueuedAt: 1,
      request: {
        targetDir: "/synthetic/private-queue-target",
        streams: ["oss"],
      },
    });
    const seed = new DatabaseSync(dbPath);
    seed
      .prepare(
        "INSERT INTO queued_scans (ticket_id,enqueued_at,state,scan_id) VALUES (?,1,'started',?)",
      )
      .run("synthetic-started", "selected");
    seed.close();
    await exportReport("selected", join(root, "portable-without-queue"));
    const portable = openOutputDb(join(root, "portable-without-queue"));
    try {
      expect(
        portable.prepare("SELECT COUNT(*) AS n FROM queued_scans").get()?.n,
      ).toBe(0);
      expect(portable.prepare("SELECT id FROM scans").all()).toEqual([
        { id: "selected" },
      ]);
      expect(store.scanQueue.get("synthetic-pending")?.request?.targetDir).toBe(
        "/synthetic/private-queue-target",
      );
      expect(store.scanQueue.get("synthetic-started")?.state).toBe("started");
    } finally {
      portable.close();
    }
  });

  it("carries schema v12 with the progress snapshot", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    recordScan(store, { id: "selected", excerpt: "masked finding excerpt" });
    store.updateProgress(
      "selected",
      1,
      2,
      undefined,
      JSON.stringify({
        perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
        streamActivity: { agw: 2000 },
      }),
    );
    const outDir = join(root, "portable-v11");
    expect(await exportReport("selected", outDir)).toBe(outDir);
    const portable = openOutputDb(outDir);
    try {
      expect(
        Number(portable.prepare("PRAGMA user_version").get()?.user_version),
      ).toBe(12);
      expect(
        portable
          .prepare("SELECT progress_json FROM scans WHERE id = 'selected'")
          .get(),
      ).toEqual({
        progress_json: JSON.stringify({
          perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
          streamActivity: { agw: 2000 },
        }),
      });
      expect(
        portable
          .prepare("SELECT stream_state_json FROM scans WHERE id = 'selected'")
          .get(),
      ).toEqual({ stream_state_json: null });
    } finally {
      portable.close();
    }
  });
});
