// Compatibility pin (ADR 0009): a schema-v8 database written while the Laya
// stream and `triage` mode existed must stay readable after their removal.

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
import {
  LEGACY_V8_SCAN_ID,
  LEGACY_V8_STATEMENTS,
} from "./legacy-v8.fixture.js";

const dirs: string[] = [];
const stores: HistoryStore[] = [];

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const openLegacy = (): { store: HistoryStore; dbPath: string } => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-legacy-v8-"));
  dirs.push(dir);
  const dbPath = join(dir, "history.db");
  openHistory(dbPath).close();
  const db = new DatabaseSync(dbPath);
  try {
    for (const sql of LEGACY_V8_STATEMENTS) db.exec(sql);
  } finally {
    db.close();
  }
  const store = openHistory(dbPath);
  stores.push(store);
  return { store, dbPath };
};

describe("legacy v8 triage + laya history", () => {
  it("lists and reads the scan with its request snapshot", () => {
    const { store } = openLegacy();
    expect(HISTORY_SCHEMA_VERSION).toBe(12);
    expect(store.schemaVersion()).toBe(12);
    const list = store.listScans({ limit: 10, offset: 0 });
    expect(list.map((scan) => scan.id)).toEqual([LEGACY_V8_SCAN_ID]);
    const scan = store.getScan(LEGACY_V8_SCAN_ID);
    expect(scan).toMatchObject({
      status: "completed",
      streams: ["laya", "oss", "pi", "agw"],
    });
    expect(scan?.request).toMatchObject({
      piMode: "triage",
      piTriageThreshold: 0.3,
    });
  });

  it("reads file rows with every legacy Pi selection reason", () => {
    const { store } = openLegacy();
    const files = store.files(LEGACY_V8_SCAN_ID);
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
    expect(store.consolidatedFiles(LEGACY_V8_SCAN_ID)).toHaveLength(4);
  });

  it("reads the classifier-sensitive finding with its Pi review", () => {
    const { store } = openLegacy();
    const [finding, ...rest] = store.findings(LEGACY_V8_SCAN_ID);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      kind: "classifier-sensitive",
      detectors: ["laya"],
    });
    expect(finding?.piReviews).toHaveLength(1);
    expect(finding?.piReviews?.[0]).toMatchObject({ sourceDetector: "laya" });
    expect(store.consolidatedFindings(LEGACY_V8_SCAN_ID)).toHaveLength(1);
  });

  it("covers every checked file stream in the resume ledger", () => {
    const { dbPath } = openLegacy();
    const db = new DatabaseSync(dbPath);
    try {
      const files = db
        .prepare("SELECT sha256, streams_json FROM files WHERE scan_id = ?")
        .all(LEGACY_V8_SCAN_ID) as unknown as readonly {
        readonly sha256: unknown;
        readonly streams_json: unknown;
      }[];
      const keys = new Set(
        (
          db
            .prepare("SELECT resume_key FROM groups_done WHERE scan_id = ?")
            .all(LEGACY_V8_SCAN_ID) as unknown as readonly {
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
    const { dbPath } = openLegacy();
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
    const { store } = openLegacy();
    const decoded = decodeScanSummary(
      store.getScan(LEGACY_V8_SCAN_ID)?.summary,
    );
    expect(decoded.pi?.piCoverage).toMatchObject({
      mode: "triage",
      threshold: 0.3,
      notSelected: 1,
    });
    expect(decoded.timings).toEqual({ totalWallMs: 900, piCallMs: 300 });
  });

  it("migrates v8 to v12 with progress_json, stream_state_json and no snapshot", () => {
    const { store, dbPath } = openLegacy();
    expect(store.getScan(LEGACY_V8_SCAN_ID)?.progress).toBeUndefined();
    expect(store.getScan(LEGACY_V8_SCAN_ID)?.streamState).toBeUndefined();
    const db = new DatabaseSync(dbPath);
    try {
      expect(
        db
          .prepare(
            "SELECT progress_json, stream_state_json FROM scans WHERE id = ?",
          )
          .get(LEGACY_V8_SCAN_ID),
      ).toEqual({ progress_json: null, stream_state_json: null });
    } finally {
      db.close();
    }
  });
});
