import { DatabaseSync } from "node:sqlite";

import type { GroupCompleted } from "@codescan/core";
import { describe, expect, it } from "vitest";

import type { HistoryStore } from "../history-contract/history-store.js";
import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  PI_REVIEW,
  scanInput,
  tempDir,
} from "./open-history.fixture.js";

const runSql = (dbPath: string, sql: string): void => {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(sql).run();
  } finally {
    db.close();
  }
};

const seededDb = (group: GroupCompleted = completedGroup()): string => {
  const dbPath = dbPathIn(tempDir());
  const store = openStore(dbPath);
  const runId = store.openScan(scanInput());
  store.recordGroup("scan-1", group, { runId });
  store.close();
  return dbPath;
};

const runCorruptStreamKey = (): void => {
  const dbPath = seededDb();
  runSql(dbPath, `UPDATE files SET streams_json = '{"oss;drop":"checked"}'`);

  const reopened = openStore(dbPath);
  expect(() => reopened.files("scan-1")).toThrow(/invalid id/);
};

const corruptStreamKeyTest = (): void => {
  it("a corrupt file stream-map key fails the read with a safe error", runCorruptStreamKey);
};

const runExtraSpanField = (): void => {
  const dbPath = seededDb(completedGroup({ findings: [finding({ piReviews: [PI_REVIEW] })] }));
  runSql(
    dbPath,
    `UPDATE findings SET span_json = '{"startLine":1,"endLine":1,"text":"leak"}'
     WHERE scan_id = 'scan-1'`,
  );
  const reopened = openStore(dbPath);
  expect(() => reopened.findings("scan-1")).toThrow(/invalid span/);
  reopened.close();

  // Same for the span inside a stored Pi review.
  runSql(
    dbPath,
    `UPDATE findings SET span_json = NULL,
       pi_reviews_json = json_set(pi_reviews_json, '$[0].span.text', 'leak')
     WHERE scan_id = 'scan-1'`,
  );
  expect(() => openStore(dbPath).findings("scan-1")).toThrow(/invalid Pi reviews/);
};

const extraSpanFieldTest = (): void => {
  it(
    "a span row with an extra field fails the read — tampered spans never reach a report",
    runExtraSpanField,
  );
};

const runCorruptSpan = (): void => {
  const dbPath = seededDb(completedGroup({ findings: [finding()] }));
  // Tamper with the persisted span — an inverted range must not
  // decode back into a valid Finding.
  runSql(
    dbPath,
    `UPDATE findings SET span_json = '{"startLine":9,"endLine":2}'
     WHERE scan_id = 'scan-1'`,
  );

  const reopened = openStore(dbPath);
  expect(() => reopened.findings("scan-1")).toThrow(/invalid span/);
  expect(() => reopened.storedResultsForStream("scan-1", "oss", { inputFp: "cfg-1" })).toThrow(
    /invalid span/,
  );
};

const corruptSpanTest = (): void => {
  it(
    "a corrupt span row fails the read with a safe error — findings never reach a report",
    runCorruptSpan,
  );
};

const CORRUPT_COLUMNS = [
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
] as const;

const runCorruptColumn = (_column: string, sql: string, pattern: RegExp): void => {
  const dbPath = seededDb(completedGroup({ findings: [finding()] }));
  // Untrusted persisted fields must not decode into a Finding —
  // control characters and non-token ids are corruption.
  runSql(dbPath, sql);

  const reopened = openStore(dbPath);
  expect(() => reopened.findings("scan-1")).toThrow(pattern);
  expect(() =>
    reopened.storedResultsForStream("scan-1", "oss", {
      inputFp: "cfg-1",
    }),
  ).toThrow(pattern);
};

const corruptColumnTest = (): void => {
  it.each(CORRUPT_COLUMNS)("a corrupt %s row fails the read with a safe error", runCorruptColumn);
};

interface CorruptRead {
  readonly name: string;
  readonly sql: string;
  readonly read: (store: HistoryStore) => unknown;
  readonly pattern: RegExp;
}

const CORRUPT_READS: readonly CorruptRead[] = [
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
];

const runCorruptRead = ({ sql, read, pattern }: CorruptRead): void => {
  const dbPath = seededDb(completedGroup({ findings: [finding()] }));
  // A malformed enum/JSON blob must surface as a decoding error —
  // never silently decode into a "valid" result.
  runSql(dbPath, sql);

  const reopened = openStore(dbPath);
  expect(() => read(reopened)).toThrow(pattern);
};

const corruptReadTest = (): void => {
  it.each(CORRUPT_READS)("a corrupt $name row fails the read with a safe error", runCorruptRead);
};

const runStreamCoverage = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput({ streams: ["oss"] }));

  const runId = store.openStreamRun("scan-1", "agw", "agw@1", "cfg-1");
  expect(store.getScan("scan-1")?.streams).toEqual(["oss"]);

  expect(store.finishScanRun(runId, { status: "completed", markStream: "agw" })).toBe(true);
  expect(store.getScan("scan-1")?.streams).toEqual(["oss", "agw"]);

  const stoppedRunId = store.openStreamRun("scan-1", "pi", "pi@1", "cfg-2");
  expect(
    store.finishScanRun(stoppedRunId, {
      status: "stopped-manual",
      markStream: "pi",
    }),
  ).toBe(true);
  expect(store.getScan("scan-1")?.streams).toEqual(["oss", "agw"]);
};

const streamCoverageTest = (): void => {
  it("adds stream coverage only after a completed stream run", runStreamCoverage);
};

const strictDecodingTests = (): void => {
  corruptStreamKeyTest();
  extraSpanFieldTest();
  corruptSpanTest();
  corruptColumnTest();
  corruptReadTest();
};

describe("strict row decoding", () => {
  strictDecodingTests();
});

describe("stream runs", () => {
  streamCoverageTest();
});
