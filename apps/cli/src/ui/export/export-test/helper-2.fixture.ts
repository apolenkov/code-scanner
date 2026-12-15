import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Finding, PiCoverageSummary, PiReviewProvenance } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { expect, it } from "vitest";

import {
  historyAt,
  makeHome,
  recordGroup,
  recordScan,
  testSha,
} from "../../../test-utils/ui-api/ui-export.fixture.js";
import { exportReport } from "../export.js";
import type {
  PiRowState,
  SplitArray0001Type,
  SplitStep0003Context,
  SplitStep0006Context,
  SplitStep0007Context,
  SplitStep0010Context,
  SplitStep0013Context,
} from "./helper-1.fixture.js";
import {
  caseConst0001,
  caseStep0003,
  caseStep0004,
  caseStep0013,
  caseStep0014,
  EXCLUDED,
  layaAssessment,
  piCoverage,
  piProvenance,
  piReview,
  seedLegacyLayaAssessment,
  splitStep0001,
  splitStep0005,
  SYMLINK_ROW,
} from "./helper-1.fixture.js";

const recordPseudoGroup = (
  store: ReturnType<typeof openHistory>,
  scanId: string,
  pi: PiRowState,
): void => {
  const ref = caseConst0001;
  caseStep0002({ store, scanId, ref, pi });
};

const seedPiScan = (
  store: ReturnType<typeof openHistory>,
  scanId: string,
  metadata: { readonly piAttempts?: number } = {},
): void => {
  caseStep0003(store, scanId, metadata);
  caseStep0004(store, scanId);
};

function caseStep0002(
  context: Readonly<{
    readonly store: import("@codescan/history").HistoryStore;
    readonly scanId: string;
    readonly ref: {
      path: string;
      absPath: string;
      mode: number;
      sha256: string;
      sizeBytes: number;
    };
    readonly pi: PiRowState;
  }>,
): void {
  const { store, scanId, ref, pi } = context;
  splitStep0003({ store, scanId, ref, pi });
}

function splitStep0003(splitContext: SplitStep0003Context): void {
  const { store, scanId, ref, pi } = splitContext;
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
}

async function splitStep0004(
  outDir: string,
  findingsDocument: {
    findings: readonly Finding[];
    files: readonly { piStatus?: string; piReason?: string; piSelectionReason?: string }[];
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
  },
): Promise<void> {
  const summary = JSON.parse(await readFile(join(outDir, "summary.json"), "utf8")) as {
    timings: { totalWallMs: number; piCallMs: number };
    piCoverage: PiCoverageSummary;
    piProvenance: PiReviewProvenance | null;
  };
  expect(summary).toMatchObject({
    timings: { totalWallMs: 12, piCallMs: 3 },
    piCoverage,
    piProvenance,
  });
  splitStep0001(summary, findingsDocument);
}

async function splitStep0006(splitContext: SplitStep0006Context): Promise<void> {
  const { dbPath, scanId, sha256, store, pi, timings, root } = splitContext;
  seedLegacyLayaAssessment(dbPath, scanId, sha256, [`${scanId}.ts`]);
  expect(store.getScan(scanId)?.summary).toMatchObject({ pi, timings });
  const outDir = join(root, "pi-export");
  await exportReport(scanId, outDir);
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
  await splitStep0004(outDir, findingsDocument);
}

async function splitStep0007(splitContext: SplitStep0007Context): Promise<void> {
  const { store, scanId, sha256, dbPath, pi, timings, root } = splitContext;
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
  await splitStep0006({ dbPath, scanId, sha256, store, pi, timings, root });
}

export async function splitStep0009(): Promise<void> {
  const { root, dbPath } = await makeHome();
  seedPiScan(historyAt(dbPath), "attempts", { piAttempts: 3 });
  const outDir = join(root, "attempts-export");
  await exportReport("attempts", outDir);
  const usage = {
    piTokens: { input: 7, output: 3 },
    piCalls: 1,
    piAttempts: 3,
  };
  expect(JSON.parse(await readFile(join(outDir, "summary.json"), "utf8"))).toMatchObject({
    usage,
  });
  const portable = historyAt(join(outDir, "findings.db"));
  expect(portable.getScan("attempts")?.summary).toMatchObject({ usage });
}

async function splitStep0010(splitContext: SplitStep0010Context): Promise<void> {
  const { store, scanId, pi, timings, sha256, dbPath, root } = splitContext;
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
  await splitStep0007({ store, scanId, sha256, dbPath, pi, timings, root });
}

export async function splitStep0011(): Promise<void> {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  const scanId = "enabled";
  const sha256 = testSha(`finding-${scanId}`);
  const timings = { totalWallMs: 12, layaCallMs: 4, piCallMs: 3 };
  const pi = {
    piCoverage,
    layaAssessments: [{ sha256, paths: [`${scanId}.ts`], assessment: layaAssessment }],
    piProvenance,
  };
  await splitStep0010({ store, scanId, pi, timings, sha256, dbPath, root });
}

export async function splitStep0012(): Promise<void> {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  seedPiScan(store, "excluded");
  recordPseudoGroup(store, "excluded", EXCLUDED);
  store.recordReadVerdicts("excluded", [{ ...SYMLINK_ROW, ...EXCLUDED }]);
  const outDir = join(root, "excluded-export");
  await exportReport("excluded", outDir);
  const summary = JSON.parse(await readFile(join(outDir, "summary.json"), "utf8")) as {
    piCoverage: PiCoverageSummary;
  };
  expect(summary.piCoverage).toEqual(piCoverage);
}

async function splitStep0013(splitContext: SplitStep0013Context): Promise<void> {
  const { store, sha256, dbPath, root } = splitContext;
  recordGroup(
    store,
    "disabled",
    "finding-disabled",
    "disabled.ts",
    "masked Laya-only finding",
    "agw",
    sha256,
  );
  await splitStep0005(dbPath, sha256, root);
}

function splitStep0014(): void {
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
    await splitStep0013({ store, sha256, dbPath, root });
  });
}

function splitStep0015(): void {
  it("rejects persisted Pi provenance carrying unexpected keys", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    caseStep0013(store);
    await caseStep0014(store, root);
  });
  splitStep0014();
}

export async function splitStep0016(
  seed: (store: ReturnType<typeof openHistory>, scanId: string) => void,
): Promise<void> {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  seedPiScan(store, "legacy");
  seed(store, "legacy");
  await expect(exportReport("legacy", join(root, "legacy-export"))).rejects.toMatchObject({
    code: "export-metadata-invalid",
  });
}

function splitStep0018(): void {
  splitStep0015();
}

function splitStep0019(): void {
  splitStep0018();
}

function splitStep0020(): void {
  splitStep0019();
}

export function splitStep0021(): void {
  splitStep0020();
}

export function splitArray0001(): SplitArray0001Type {
  return [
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
  ];
}
