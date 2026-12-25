import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Finding } from "@codescan/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { historicJevFingerprint, judgmentInputHash } from "../../judge/judge-overlay.js";
import { forEachSequential } from "../../test-utils/scan/async-fixture.js";
import {
  cleanupFixtures,
  historyAt,
  makeHome,
  openOutputDb,
  recordGroup,
  recordScan,
  setStoredRequestJson,
  storedRequestJson,
} from "../../test-utils/ui/ui-export.fixture.js";
import { exportReport } from "./export.js";

const GATE_HOST = "host";

vi.mock("@codescan/report", async (importOriginal) =>
  (await import("../../test-utils/ui/ui-export-mocks.fixture.js")).reportMock(importOriginal),
);
vi.mock("../../viewer-template.js", async () =>
  (await import("../../test-utils/ui/ui-export-mocks.fixture.js")).viewerTemplateMock(),
);

const SELECTED_SUMMARY_SECRET = "SELECTED_SUMMARY_SECRET_SENTINEL";
const SELECTED_DETAIL_SECRET = "SELECTED_DETAIL_SECRET_SENTINEL";
const OTHER_SCAN_SECRET = "OTHER_SCAN_SECRET_SENTINEL";

const seedHistoricalJudgment = (input: {
  readonly dbPath: string;
  readonly scanId: string;
  readonly findingId: string;
  readonly inputHash: string;
}): void => {
  const { dbPath, scanId, findingId, inputHash } = input;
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

const prepareSelectedExport = async (): Promise<{
  readonly root: string;
  readonly dbPath: string;
  readonly outDir: string;
}> => {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  recordScan(store, {
    id: "selected",
    excerpt: "masked finding excerpt",
    summary: {
      durationMs: 30,
      usage: { piTokens: { input: 0, output: 0 }, piCalls: 0 },
      timings: { totalWallMs: 30, layaCallMs: 0, piCallMs: 0 },
      arbitrary: SELECTED_SUMMARY_SECRET,
    },
    detail: { arbitrary: SELECTED_DETAIL_SECRET },
  });
  recordScan(store, {
    id: "other",
    excerpt: OTHER_SCAN_SECRET,
    summary: { arbitrary: OTHER_SCAN_SECRET },
    detail: { arbitrary: OTHER_SCAN_SECRET },
  });
  const outDir = join(root, "portable");
  expect(await exportReport("selected", outDir)).toBe(outDir);
  return { root, dbPath, outDir };
};

const assertPortableSchema = (portable: DatabaseSync): void => {
  expect(portable.prepare("SELECT * FROM run_lock").all()).toEqual([]);
  expect(portable.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  ["files", "findings", "groups_done", "scan_runs"].forEach((table) => {
    expect(portable.prepare(`SELECT DISTINCT scan_id FROM ${table}`).all()).toEqual([
      { scan_id: "selected" },
    ]);
  });
  expect(portable.prepare("SELECT * FROM judgments").all()).toEqual([]);
  expect(
    portable.prepare("SELECT summary_json FROM scans WHERE id = 'selected'").get()?.summary_json,
  ).toContain('"counts"');
};

const assertSelectedPortableRows = (outDir: string): void => {
  const portable = openOutputDb(outDir);
  try {
    expect(
      portable
        .prepare("SELECT id FROM scans")
        .all()
        .map((row) => row.id),
    ).toEqual(["selected"]);
    expect(portable.prepare("SELECT detail_json FROM scan_runs").all()).toEqual([
      { detail_json: null },
    ]);
    assertPortableSchema(portable);
  } finally {
    portable.close();
  }
};

const assertSelectedFindings = async (outDir: string): Promise<void> => {
  const findings = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    findings: readonly Finding[];
    files: readonly { path: string }[];
  };
  const summary = JSON.parse(await readFile(join(outDir, "summary.json"), "utf8")) as {
    counts: { files: number; findings: number };
  };
  expect(findings.findings.map((finding) => finding.id)).toEqual(["finding-selected"]);
  expect(summary.counts).toMatchObject({ files: 1, findings: 1 });
  expect(findings.files.map((file) => file.path)).toEqual(["selected.ts"]);
};

const assertOwnerOnlyArtifacts = async (outDir: string): Promise<void> => {
  expect((await stat(outDir)).mode & 0o777).toBe(0o700);
  await forEachSequential(
    (await readdir(outDir)).filter((file) => file !== "findings.db"),
    async (name) => {
      expect((await stat(join(outDir, name))).mode & 0o777).toBe(0o600);
    },
  );
  expect((await stat(join(outDir, "findings.db"))).mode & 0o777).toBe(0o600);
  expect(existsSync(join(outDir, "findings.db-wal"))).toBe(false);
  expect(existsSync(join(outDir, "findings.db-shm"))).toBe(false);
};

const exportJudgedScan = async (): Promise<{
  readonly root: string;
  readonly dbPath: string;
}> => {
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
  seedHistoricalJudgment({
    dbPath,
    scanId: "judged",
    findingId: base.id,
    inputHash: judgmentInputHash(base, new Map([[file.path, file.sha256]])),
  });
  const outDir = join(root, "judged-export");
  await exportReport("judged", outDir);
  return { root, dbPath };
};

afterEach(cleanupFixtures);

const testPublishesOnlySelected = async (): Promise<void> => {
  const { outDir } = await prepareSelectedExport();
  const documents = await artifactBytes(outDir);
  [SELECTED_SUMMARY_SECRET, SELECTED_DETAIL_SECRET, OTHER_SCAN_SECRET].forEach((secret) => {
    documents.forEach((bytes) => {
      expect(bytes.includes(Buffer.from(secret))).toBe(false);
    });
  });
};

const testWritesExpectedArtifacts = async (): Promise<void> => {
  const { outDir } = await prepareSelectedExport();
  expect((await readdir(outDir)).toSorted((a, b) => a.localeCompare(b))).toEqual([
    "findings.db",
    "findings.json",
    "findings.sarif",
    "fix-request.md",
    "index.html",
    "remediation-plan.md",
    "summary.json",
  ]);
  await assertOwnerOnlyArtifacts(outDir);
};

const testCopiesSelectedScan = async (): Promise<void> => {
  const { outDir } = await prepareSelectedExport();
  assertSelectedPortableRows(outDir);
  await assertSelectedFindings(outDir);
};

const testLinksFileVerdicts = async (): Promise<void> => {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  recordScan(store, { id: "merged", excerpt: "masked name" });
  const path = "merged.ts";
  const sha = "finding-merged".padEnd(64, "a").slice(0, 64);
  recordGroup(store, "merged", "second-id", path, "masked name", "oss", sha);
  const outDir = join(root, "merged-report");
  await exportReport("merged", outDir);
  const payload = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    findings: readonly Finding[];
    files: readonly { findingIds: readonly string[] }[];
  };
  expect(payload.findings).toHaveLength(1);
  expect(payload.files[0]?.findingIds).toEqual([payload.findings[0]?.id]);
};

const testExportsJudgedFinding = async (): Promise<void> => {
  const { root } = await exportJudgedScan();
  const outDir = join(root, "judged-export");
  const payload = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    findings: readonly Finding[];
  };
  const summary = JSON.parse(await readFile(join(outDir, "summary.json"), "utf8")) as {
    detectorVersions: readonly string[];
    counts: { bySeverity: Readonly<Record<string, number>> };
  };
  expect(payload.findings).toMatchObject([{ confidence: "low", severity: "low" }]);
  expect(summary.counts.bySeverity).toEqual({ low: 1 });
  expect(summary.detectorVersions).toEqual(["agw@1.0.0"]);
};

const testExportsConfiguredHistory = async (): Promise<void> => {
  const { root, dbPath } = await makeHome();
  const historyPath = join(root, "isolated", "history.db");
  const store = historyAt(historyPath);
  recordScan(store, {
    id: "isolated",
    excerpt: "isolated masked finding",
  });
  const outDir = join(root, "isolated-export");
  await exportReport("isolated", outDir, { historyPath });
  const payload = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    findings: readonly Finding[];
  };
  expect(payload.findings.map((finding) => finding.id)).toEqual(["finding-isolated"]);
  expect(existsSync(dbPath)).toBe(false);
};

const testMasksShapeInFixRequest = async (): Promise<void> => {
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
};

const testStripsRevealExcerpts = async (): Promise<void> => {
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
  (await artifactBytes(outDir)).forEach((bytes) => {
    expect(bytes.includes(Buffer.from(revealSecret))).toBe(false);
  });
  expect(JSON.parse(await readFile(join(outDir, "summary.json"), "utf8"))).toMatchObject({
    reveal: true,
    excerptMode: "not-stored",
  });
  const findingsDocument = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    findings: readonly { excerpt: string }[];
  };
  expect(findingsDocument.findings[0]?.excerpt).toBe("…");
};

const testExportsKnownRequestFields = async (): Promise<void> => {
  const { root, dbPath } = await makeHome();
  recordScan(historyAt(dbPath), { id: "extra", excerpt: "masked" });
  const written = storedRequestJson(dbPath, "extra");
  const withExtra = JSON.stringify({
    ...(JSON.parse(written) as Record<string, unknown>),
    piGate: { url: `http://user:SECRET_PASS@${GATE_HOST}` },
  });
  setStoredRequestJson(dbPath, "extra", withExtra);

  const outDir = join(root, "extra-export");
  await exportReport("extra", outDir);

  // The copy is exactly what this build would have written itself; the
  // source row stays as stored.
  expect(storedRequestJson(join(outDir, "findings.db"), "extra")).toBe(written);
  expect(storedRequestJson(dbPath, "extra")).toBe(withExtra);
};

describe("exportReport", () => {
  it(
    "publishes only the selected scan and removes arbitrary JSON from all six artifacts",
    testPublishesOnlySelected,
  );
  it("writes only the expected artifacts with owner-only permissions", testWritesExpectedArtifacts);
  it("copies only the selected scan into the portable findings.db", testCopiesSelectedScan);
  it("links file verdicts to fused finding identifiers", testLinksFileVerdicts);
  it("exports the same current finding with a matching judgment overlay", testExportsJudgedFinding);
  it("exports from an explicitly configured history database", testExportsConfiguredHistory);
  it(
    "names the mask shape the stored excerpts show in the exported fix request",
    testMasksShapeInFixRequest,
  );
  it(
    "strips reveal excerpts even when an older database contains plaintext",
    testStripsRevealExcerpts,
  );
  it("exports only the known fields of a stored request snapshot", testExportsKnownRequestFields);
});
