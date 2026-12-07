// Compatibility pin (ADR 0009): rows written while the Laya stream and the
// `triage` mode existed must stay readable in a database of the current schema.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import type { HistoryStore } from "./index.js";
import {
  decodeScanSummary,
  HISTORY_SCHEMA_VERSION,
  openHistory,
} from "./index.js";
import { STORED_SCAN_ID, STORED_STATEMENTS } from "./stored-values.fixture.js";

const dirs: string[] = [];
const stores: HistoryStore[] = [];

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const openSeeded = (): { store: HistoryStore; dbPath: string } => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-stored-values-"));
  dirs.push(dir);
  const dbPath = join(dir, "history.db");
  openHistory(dbPath).close();
  const db = new DatabaseSync(dbPath);
  try {
    for (const sql of STORED_STATEMENTS) db.exec(sql);
  } finally {
    db.close();
  }
  const store = openHistory(dbPath);
  stores.push(store);
  return { store, dbPath };
};

describe("stored triage + laya history", () => {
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

  it("covers every checked file stream in the resume ledger", () => {
    const { dbPath } = openSeeded();
    const db = new DatabaseSync(dbPath);
    try {
      const files = db
        .prepare("SELECT sha256, streams_json FROM files WHERE scan_id = ?")
        .all(STORED_SCAN_ID) as unknown as readonly {
        readonly sha256: unknown;
        readonly streams_json: unknown;
      }[];
      const keys = new Set(
        (
          db
            .prepare("SELECT resume_key FROM groups_done WHERE scan_id = ?")
            .all(STORED_SCAN_ID) as unknown as readonly {
            readonly resume_key: unknown;
          }[]
        ).map((row) => String(row.resume_key)),
      );
      // The writer records one `<sha>|<stream>` key per checked stream
      // group, so a checked file stream without its key is a fixture the
      // writer could never have produced.
      expect(files).not.toHaveLength(0);
      for (const file of files) {
        const streams = JSON.parse(String(file.streams_json)) as Record<
          string,
          unknown
        >;
        for (const [stream, status] of Object.entries(streams)) {
          if (status !== "checked") continue;
          expect(keys.has(`${String(file.sha256)}|${stream}`)).toBe(true);
        }
      }
    } finally {
      db.close();
    }
  });

  it("keeps the laya_assessments row", () => {
    const { dbPath } = openSeeded();
    const db = new DatabaseSync(dbPath);
    try {
      expect(
        db.prepare("SELECT COUNT(*) AS n FROM laya_assessments").get()?.n,
      ).toBe(1);
    } finally {
      db.close();
    }
  });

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

  it("reads a row without progress and stream state as having none", () => {
    const { store } = openSeeded();
    expect(store.getScan(STORED_SCAN_ID)?.progress).toBeUndefined();
    expect(store.getScan(STORED_SCAN_ID)?.streamState).toBeUndefined();
  });
});
