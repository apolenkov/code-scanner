import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import type { HistoryStore } from "./history-store.js";
import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  PI_REVIEW,
  registerCleanup,
  scanInput,
  stores,
  tempDir,
} from "./open-history.fixture.js";

registerCleanup();

describe("strict row decoding", () => {
  it("a corrupt file stream-map key fails the read with a safe error", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    const runId = store.openScan(scanInput());
    store.recordGroup("scan-1", completedGroup(), { runId });
    store.close();
    stores.splice(stores.indexOf(store), 1);

    const raw = new DatabaseSync(dbPath);
    raw
      .prepare(`UPDATE files SET streams_json = '{"oss;drop":"checked"}'`)
      .run();
    raw.close();

    const reopened = openStore(dbPath);
    expect(() => reopened.files("scan-1")).toThrow(/invalid id/);
  });

  it("a span row with an extra field fails the read — tampered spans never reach a report", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    const runId = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({ findings: [finding({ piReviews: [PI_REVIEW] })] }),
      { runId },
    );
    store.close();
    stores.splice(stores.indexOf(store), 1);

    const raw = new DatabaseSync(dbPath);
    raw
      .prepare(
        `UPDATE findings SET span_json = '{"startLine":1,"endLine":1,"text":"leak"}'
         WHERE scan_id = 'scan-1'`,
      )
      .run();
    raw.close();
    const reopened = openStore(dbPath);
    expect(() => reopened.findings("scan-1")).toThrow(/invalid span/);
    reopened.close();
    stores.splice(stores.indexOf(reopened), 1);

    // Same for the span inside a stored Pi review.
    const rawReview = new DatabaseSync(dbPath);
    rawReview
      .prepare(
        `UPDATE findings SET span_json = NULL,
           pi_reviews_json = json_set(pi_reviews_json, '$[0].span.text', 'leak')
         WHERE scan_id = 'scan-1'`,
      )
      .run();
    rawReview.close();
    expect(() => openStore(dbPath).findings("scan-1")).toThrow(
      /invalid Pi reviews/,
    );
  });

  it("a corrupt span row fails the read with a safe error — findings never reach a report", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    const runId = store.openScan(scanInput());
    store.recordGroup("scan-1", completedGroup({ findings: [finding()] }), {
      runId,
    });
    store.close();
    stores.splice(stores.indexOf(store), 1);

    // Tamper with the persisted span — an inverted range must not
    // decode back into a valid Finding.
    const raw = new DatabaseSync(dbPath);
    raw
      .prepare(
        `UPDATE findings SET span_json = '{"startLine":9,"endLine":2}'
         WHERE scan_id = 'scan-1'`,
      )
      .run();
    raw.close();

    const reopened = openStore(dbPath);
    expect(() => reopened.findings("scan-1")).toThrow(/invalid span/);
    expect(() =>
      reopened.storedResultsForStream("scan-1", "oss", { inputFp: "cfg-1" }),
    ).toThrow(/invalid span/);
  });

  it.each([
    [
      "detector_version",
      `UPDATE findings SET detector_version = 'oss@1
oops' WHERE scan_id = 'scan-1'`,
      /detector_version is invalid/,
    ],
    [
      "detector_ids_json",
      `UPDATE findings SET detector_ids_json = '["oss;drop"]'
       WHERE scan_id = 'scan-1'`,
      /detector_ids_json has an invalid id/,
    ],
    [
      "engines_json",
      `UPDATE findings SET engines_json = '["mystery"]'
       WHERE scan_id = 'scan-1'`,
      /engines_json holds unexpected/,
    ],
  ])(
    "a corrupt %s row fails the read with a safe error",
    (_column, sql, pattern) => {
      const dbPath = dbPathIn(tempDir());
      const store = openStore(dbPath);
      const runId = store.openScan(scanInput());
      store.recordGroup("scan-1", completedGroup({ findings: [finding()] }), {
        runId,
      });
      store.close();
      stores.splice(stores.indexOf(store), 1);

      // Untrusted persisted fields must not decode into a Finding —
      // control characters and non-token ids are corruption.
      const raw = new DatabaseSync(dbPath);
      raw.prepare(sql).run();
      raw.close();

      const reopened = openStore(dbPath);
      expect(() => reopened.findings("scan-1")).toThrow(pattern);
      expect(() =>
        reopened.storedResultsForStream("scan-1", "oss", {
          inputFp: "cfg-1",
        }),
      ).toThrow(pattern);
    },
  );

  it.each<{
    name: string;
    sql: string;
    read: (store: HistoryStore) => unknown;
    pattern: RegExp;
  }>([
    {
      name: "findings.kind",
      sql: `UPDATE findings SET kind = 'mystery' WHERE scan_id = 'scan-1'`,
      read: (store) => store.findings("scan-1"),
      pattern: /kind holds unexpected/,
    },
    // files.verdict carries a CHECK constraint — corruption is refused at
    // write time there; kind/summary/streams have no such guard.
    {
      name: "scans.summary_json",
      sql: `UPDATE scans SET summary_json = '{corrupt' WHERE id = 'scan-1'`,
      read: (store) => store.getScan("scan-1"),
      pattern: /summary_json holds invalid JSON/,
    },
    {
      name: "scans.streams_json",
      sql: `UPDATE scans SET streams_json = '[1]' WHERE id = 'scan-1'`,
      read: (store) => store.getScan("scan-1"),
      pattern: /not a string array/,
    },
  ])(
    "a corrupt $name row fails the read with a safe error",
    ({ sql, read, pattern }) => {
      const dbPath = dbPathIn(tempDir());
      const store = openStore(dbPath);
      const runId = store.openScan(scanInput());
      store.recordGroup("scan-1", completedGroup({ findings: [finding()] }), {
        runId,
      });
      store.close();
      stores.splice(stores.indexOf(store), 1);

      // A malformed enum/JSON blob must surface as a decoding error —
      // never silently decode into a "valid" result.
      const raw = new DatabaseSync(dbPath);
      raw.prepare(sql).run();
      raw.close();

      const reopened = openStore(dbPath);
      expect(() => read(reopened)).toThrow(pattern);
    },
  );
});

describe("stream runs", () => {
  it("adds stream coverage only after a completed stream run", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ streams: ["oss"] }));

    const runId = store.openStreamRun("scan-1", "agw", "agw@1", "cfg-1");
    expect(store.getScan("scan-1")?.streams).toEqual(["oss"]);

    expect(
      store.finishScanRun(runId, { status: "completed", markStream: "agw" }),
    ).toBe(true);
    expect(store.getScan("scan-1")?.streams).toEqual(["oss", "agw"]);

    const stoppedRunId = store.openStreamRun("scan-1", "pi", "pi@1", "cfg-2");
    expect(
      store.finishScanRun(stoppedRunId, {
        status: "stopped-manual",
        markStream: "pi",
      }),
    ).toBe(true);
    expect(store.getScan("scan-1")?.streams).toEqual(["oss", "agw"]);
  });
});
