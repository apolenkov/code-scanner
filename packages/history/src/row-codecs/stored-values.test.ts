// Compatibility pin (ADR 0009): rows written while the Laya stream and the
// `triage` mode existed must stay readable in a database of the current schema.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it, onTestFinished } from "vitest";

import type { HistoryStore } from "../index.js";
import { decodeScanSummary, HISTORY_SCHEMA_VERSION, openHistory } from "../index.js";
import { STORED_SCAN_ID, STORED_STATEMENTS } from "../stored-values.fixture.js";

const openSeeded = (): { store: HistoryStore; dbPath: string } => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-stored-values-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const dbPath = join(dir, "history.db");
  openHistory(dbPath).close();
  const db = new DatabaseSync(dbPath);
  try {
    STORED_STATEMENTS.forEach((sql) => {
      db.exec(sql);
    });
  } finally {
    db.close();
  }
  const store = openHistory(dbPath);
  onTestFinished(() => {
    store.close();
  });
  return { store, dbPath };
};

interface StoredFileRow {
  readonly sha256: unknown;
  readonly streams_json: unknown;
}

interface StoredKeyRow {
  readonly resume_key: unknown;
}

const streamLedgerCheck = (
  dbPath: string,
): { readonly fileCount: number; readonly missingKeys: readonly string[] } => {
  const db = new DatabaseSync(dbPath);
  try {
    const files = db
      .prepare("SELECT sha256, streams_json FROM files WHERE scan_id = ?")
      .all(STORED_SCAN_ID) as unknown as readonly StoredFileRow[];
    const keys = new Set(
      (
        db
          .prepare("SELECT resume_key FROM groups_done WHERE scan_id = ?")
          .all(STORED_SCAN_ID) as unknown as readonly StoredKeyRow[]
      ).map((row) => String(row.resume_key)),
    );
    const missingKeys = files.flatMap((file) => {
      const streams = JSON.parse(String(file.streams_json)) as Record<string, unknown>;
      return Object.entries(streams)
        .filter(([, status]) => status === "checked")
        .map(([stream]) => `${String(file.sha256)}|${stream}`)
        .filter((key) => !keys.has(key));
    });
    return { fileCount: files.length, missingKeys };
  } finally {
    db.close();
  }
};

const rowCount = (dbPath: string, table: string): unknown => {
  const db = new DatabaseSync(dbPath);
  try {
    return db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n;
  } finally {
    db.close();
  }
};

const requestSnapshotTest = (): void => {
  it("lists and reads the scan with its request snapshot", () => {
    const { store } = openSeeded();
    expect(HISTORY_SCHEMA_VERSION).toBe(12);
    expect(store.schemaVersion()).toBe(12);
    const list = store.listScans({ limit: 10, offset: 0 });
    expect(list.map((scan) => scan.id)).toEqual([STORED_SCAN_ID]);
    const scan = store.getScan(STORED_SCAN_ID);
    expect(scan).toMatchObject({
      status: "completed",
      streams: ["laya", "oss", "pi", "agw"],
    });
    expect(scan?.request).toMatchObject({
      piMode: "triage",
      piTriageThreshold: 0.3,
    });
  });
};

const filesTest = (): void => {
  it("reads file rows with every stored Pi selection reason", () => {
    const { store } = openSeeded();
    const files = store.files(STORED_SCAN_ID);
    expect(files.map((f) => [f.path, f.piStatus, f.piReason])).toEqual([
      ["a.ts", "checked", "laya-threshold"],
      ["b.ts", "checked", "agw-oss-finding"],
      ["c.ts", "checked", "first-phase-uncertain"],
      ["d.ts", "not-selected", "pi-not-selected"],
    ]);
    expect(files[3]).toMatchObject({
      verdict: "skipped",
      skipReason: "pi-not-selected",
    });
    expect(store.consolidatedFiles(STORED_SCAN_ID)).toHaveLength(4);
  });
};

const findingTest = (): void => {
  it("reads the classifier-sensitive finding with its Pi review", () => {
    const { store } = openSeeded();
    const [finding, ...rest] = store.findings(STORED_SCAN_ID);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      kind: "classifier-sensitive",
      detectors: ["laya"],
    });
    expect(finding?.piReviews).toHaveLength(1);
    expect(finding?.piReviews?.[0]).toMatchObject({ sourceDetector: "laya" });
    expect(store.consolidatedFindings(STORED_SCAN_ID)).toHaveLength(1);
  });
};

const resumeLedgerTest = (): void => {
  it("covers every checked file stream in the resume ledger", () => {
    const { dbPath } = openSeeded();
    const { fileCount, missingKeys } = streamLedgerCheck(dbPath);
    // The writer records one `<sha>|<stream>` key per checked stream
    // group, so a checked file stream without its key is a fixture the
    // writer could never have produced.
    expect(fileCount).not.toBe(0);
    expect(missingKeys).toEqual([]);
  });
};

const layaRowTest = (): void => {
  it("keeps the laya_assessments row", () => {
    const { dbPath } = openSeeded();
    expect(rowCount(dbPath, "laya_assessments")).toBe(1);
  });
};

const summaryTest = (): void => {
  it("decodes the summary: triage coverage and timings without the removed laya call time", () => {
    const { store } = openSeeded();
    const decoded = decodeScanSummary(store.getScan(STORED_SCAN_ID)?.summary);
    expect(decoded.pi?.piCoverage).toMatchObject({
      mode: "triage",
      threshold: 0.3,
      notSelected: 1,
    });
    expect(decoded.timings).toEqual({ totalWallMs: 900, piCallMs: 300 });
  });
};

const missingProgressTest = (): void => {
  it("reads a row without progress and stream state as having none", () => {
    const { store } = openSeeded();
    expect(store.getScan(STORED_SCAN_ID)?.progress).toBeUndefined();
    expect(store.getScan(STORED_SCAN_ID)?.streamState).toBeUndefined();
  });
};

describe("stored triage + laya history", () => {
  requestSnapshotTest();
  filesTest();
  findingTest();
  resumeLedgerTest();
  layaRowTest();
  summaryTest();
  missingProgressTest();
});
