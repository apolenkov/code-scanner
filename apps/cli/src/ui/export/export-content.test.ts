import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Finding } from "@codescan/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { historicJevFingerprint, judgmentInputHash } from "../../exit-code/judge-overlay.js";
import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import {
  cleanupFixtures,
  historyAt,
  makeHome,
  openOutputDb,
  recordGroup,
  recordScan,
  setStoredRequestJson,
  storedRequestJson,
} from "../../test-utils/ui-api/ui-export.fixture.js";
import { exportReport } from "./export.js";

vi.mock("@codescan/report", async (importOriginal) =>
  (await import("../../test-utils/ui-api/ui-export-mocks.fixture.js")).reportMock(importOriginal),
);
vi.mock("../../viewer-template.js", async () =>
  (await import("../../test-utils/ui-api/ui-export-mocks.fixture.js")).viewerTemplateMock(),
);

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

afterEach(cleanupFixtures);

describe("exportReport", () => {
  it("publishes only the selected scan and removes arbitrary JSON from all six artifacts", async () => {
    const { root, dbPath } = await makeHome();
    await splitStep0017(dbPath, root);
  });

  it("links file verdicts to fused finding identifiers", async () => {
    await splitStep0012();
  });

  splitStep0015();
});

function splitStep0001(portable: DatabaseSync): void {
  expect(portable.prepare("SELECT * FROM run_lock").all()).toEqual([]);
  expect(portable.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  ["files", "findings", "groups_done", "scan_runs"].forEach((table) => {
    {
      expect(portable.prepare(`SELECT DISTINCT scan_id FROM ${table}`).all()).toEqual([
        { scan_id: "selected" },
      ]);
    }
  });
  expect(portable.prepare("SELECT * FROM judgments").all()).toEqual([]);
  expect(
    portable.prepare("SELECT summary_json FROM scans WHERE id = 'selected'").get()?.summary_json,
  ).toContain('"counts"');
}

async function splitStep0002(root: string): Promise<void> {
  const outDir = join(root, "judged-export");
  await exportReport("judged", outDir);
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
}

async function splitStep0003(outDir: string): Promise<void> {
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
}

async function splitStep0004(outDir: string): Promise<void> {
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
    splitStep0001(portable);
  } finally {
    portable.close();
  }
  await splitStep0003(outDir);
}

async function splitStep0005(outDir: string): Promise<void> {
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
  await splitStep0004(outDir);
}

async function splitStep0006(outDir: string): Promise<void> {
  expect((await readdir(outDir)).toSorted()).toEqual([
    "findings.db",
    "findings.json",
    "findings.sarif",
    "fix-request.md",
    "index.html",
    "remediation-plan.md",
    "summary.json",
  ]);
  await splitStep0005(outDir);
}

interface SplitStep0007Context {
  readonly root: string;
  readonly selectedSummarySecret: "SELECTED_SUMMARY_SECRET_SENTINEL";
  readonly selectedDetailSecret: "SELECTED_DETAIL_SECRET_SENTINEL";
  readonly otherScanSecret: "OTHER_SCAN_SECRET_SENTINEL";
}
async function splitStep0007(splitContext: SplitStep0007Context): Promise<void> {
  const { root, selectedSummarySecret, selectedDetailSecret, otherScanSecret } = splitContext;
  const outDir = join(root, "portable");
  expect(await exportReport("selected", outDir)).toBe(outDir);
  const documents = await artifactBytes(outDir);
  [selectedSummarySecret, selectedDetailSecret, otherScanSecret].forEach((secret) => {
    {
      documents.forEach((bytes) => {
        {
          expect(bytes.includes(Buffer.from(secret))).toBe(false);
        }
      });
    }
  });
  await splitStep0006(outDir);
}

async function splitStep0008(
  raw: DatabaseSync,
  root: string,
  revealSecret: "REVEAL_PLAINTEXT_SENTINEL",
): Promise<void> {
  raw.close();
  const outDir = join(root, "reveal-export");
  await exportReport("reveal", outDir);
  (await artifactBytes(outDir)).forEach((bytes) => {
    {
      expect(bytes.includes(Buffer.from(revealSecret))).toBe(false);
    }
  });
  expect(JSON.parse(await readFile(join(outDir, "summary.json"), "utf8"))).toMatchObject({
    reveal: true,
    excerptMode: "not-stored",
  });
  const findingsDocument = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    findings: readonly { excerpt: string }[];
  };
  expect(findingsDocument.findings[0]?.excerpt).toBe("…");
}

function splitStep0009(): void {
  it("exports only the known fields of a stored request snapshot", async () => {
    const { root, dbPath } = await makeHome();
    recordScan(historyAt(dbPath), { id: "extra", excerpt: "masked" });
    const written = storedRequestJson(dbPath, "extra");
    const withExtra = JSON.stringify({
      ...(JSON.parse(written) as Record<string, unknown>),
      piGate: { url: "http://user:SECRET_PASS@host" },
    });
    setStoredRequestJson(dbPath, "extra", withExtra);

    const outDir = join(root, "extra-export");
    await exportReport("extra", outDir);

    // The copy is exactly what this build would have written itself; the
    // source row stays as stored.
    expect(storedRequestJson(join(outDir, "findings.db"), "extra")).toBe(written);
    expect(storedRequestJson(dbPath, "extra")).toBe(withExtra);
  });
}

function splitStep0010(): void {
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
    await splitStep0008(raw, root, revealSecret);
  });
  splitStep0009();
}

function splitStep0011(): void {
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
  splitStep0010();
}

async function splitStep0012(): Promise<void> {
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
}

async function splitStep0013(): Promise<void> {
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
}

async function splitStep0014(
  store: import("@codescan/history").HistoryStore,
  dbPath: string,
  root: string,
): Promise<void> {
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
  await splitStep0002(root);
}

function splitStep0015(): void {
  it("exports the same current finding with a matching judgment overlay", async () => {
    const { root, dbPath } = await makeHome();
    const store = historyAt(dbPath);
    recordScan(store, {
      id: "judged",
      excerpt: "masked finding excerpt",
      judge: "jev",
    });
    await splitStep0014(store, dbPath, root);
  });
  it("exports from an explicitly configured history database", async () => {
    await splitStep0013();
  });
  splitStep0011();
}

interface SplitStep0016Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly otherScanSecret: "OTHER_SCAN_SECRET_SENTINEL";
  readonly root: string;
  readonly selectedSummarySecret: "SELECTED_SUMMARY_SECRET_SENTINEL";
  readonly selectedDetailSecret: "SELECTED_DETAIL_SECRET_SENTINEL";
}
async function splitStep0016(splitContext: SplitStep0016Context): Promise<void> {
  const { store, otherScanSecret, root, selectedSummarySecret, selectedDetailSecret } =
    splitContext;
  recordScan(store, {
    id: "other",
    excerpt: otherScanSecret,
    summary: { arbitrary: otherScanSecret },
    detail: { arbitrary: otherScanSecret },
  });
  await splitStep0007({ root, selectedSummarySecret, selectedDetailSecret, otherScanSecret });
}

async function splitStep0017(dbPath: string, root: string): Promise<void> {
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
  await splitStep0016({
    store,
    otherScanSecret,
    root,
    selectedSummarySecret,
    selectedDetailSecret,
  });
}
