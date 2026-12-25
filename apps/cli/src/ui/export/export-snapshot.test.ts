import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface, type Interface as ReadlineInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

import type { Finding } from "@codescan/core";
import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createMutableArray,
  createMutableMap,
  createMutableSet,
} from "../../state/mutable-collections.js";
import { setField } from "../../test-utils/scan/mutable-fixture.js";
import {
  cleanupFixtures,
  historyAt,
  makeHome,
  openOutputDb,
  recordScan,
  setStoredRequestJson,
  storedRequestJson,
  stores,
} from "../../test-utils/ui/ui-export.fixture.js";
import { reportControl } from "../../test-utils/ui/ui-export-mocks.fixture.js";
import { exportReport } from "./export.js";
import { copyTableScanRows } from "./export-rows.js";

vi.mock("@codescan/report", async (importOriginal) =>
  (await import("../../test-utils/ui/ui-export-mocks.fixture.js")).reportMock(importOriginal),
);
vi.mock("../../viewer-template.js", async () =>
  (await import("../../test-utils/ui/ui-export-mocks.fixture.js")).viewerTemplateMock(),
);

afterEach(cleanupFixtures);

const writerScriptOf = (dbPath: string): string =>
  String.raw`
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

const assertPortableFindingIds = (
  portable: DatabaseSync,
  report: { findings: readonly Finding[] },
): void => {
  expect(
    report.findings.map((finding) => finding.id).toSorted((a, b) => a.localeCompare(b)),
  ).toEqual(
    portable
      .prepare("SELECT finding_id FROM findings ORDER BY finding_id")
      .all()
      .map((row) => row.finding_id)
      .sort((a, b) => String(a).localeCompare(String(b))),
  );
};

const assertConcurrentExport = (
  outDir: string,
  report: { findings: readonly Finding[]; files: readonly { path: string }[] },
  summary: { counts: { files: number; findings: number } },
): void => {
  const exportedPaths = new Set(report.files.map((file) => file.path));
  expect(exportedPaths.has("A.ts")).toBe(exportedPaths.has("B.ts"));
  expect(exportedPaths.has("concurrent.ts")).toBe(true);
  const portable = openOutputDb(outDir);
  try {
    const dbPaths = portable
      .prepare("SELECT path FROM files ORDER BY path")
      .all()
      .map((row) => row.path);
    expect(dbPaths).toEqual(
      report.files.map((file) => file.path).toSorted((a, b) => a.localeCompare(b)),
    );
    expect(summary.counts).toEqual({
      files: report.files.length,
      findings: report.findings.length,
      byVerdict: { flagged: report.files.length },
      byKind: { "person-name": report.findings.length },
      bySeverity: { high: report.findings.length },
    });
    assertPortableFindingIds(portable, report);
  } finally {
    portable.close();
  }
};

const assertStoredProgressV12 = (portable: DatabaseSync): void => {
  try {
    expect(Number(portable.prepare("PRAGMA user_version").get()?.user_version)).toBe(12);
    expect(portable.prepare("SELECT progress_json FROM scans WHERE id = 'selected'").get()).toEqual(
      {
        progress_json: JSON.stringify({
          perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
          streamActivity: { agw: 2000 },
        }),
      },
    );
    expect(
      portable.prepare("SELECT stream_state_json FROM scans WHERE id = 'selected'").get(),
    ).toEqual({ stream_state_json: null });
  } finally {
    portable.close();
  }
};

const assertQueueStripped = (store: HistoryStore, portable: DatabaseSync): void => {
  try {
    expect(portable.prepare("SELECT COUNT(*) AS n FROM queued_scans").get()?.n).toBe(0);
    expect(portable.prepare("SELECT id FROM scans").all()).toEqual([{ id: "selected" }]);
    expect(store.scanQueue.get("synthetic-pending")?.request?.targetDir).toBe(
      "/synthetic/private-queue-target",
    );
    expect(store.scanQueue.get("synthetic-started")?.state).toBe("started");
  } finally {
    portable.close();
  }
};

interface WriterChannel {
  readonly waitForLine: (line: string) => Promise<void>;
  readonly lines: ReadlineInterface;
  readonly childExit: Promise<unknown[]>;
}

const connectWriterChild = (child: ChildProcessWithoutNullStreams): WriterChannel => {
  const errors = createMutableArray<string>();
  child.stderr.on("data", (chunk: Buffer) => errors.push(chunk.toString("utf8")));
  const lines = createInterface({ input: child.stdout });
  const output = createMutableSet<string>();
  const waiters = createMutableMap<string, (() => void)[]>();
  lines.on("line", (line) => {
    output.add(line);
    Array.from(waiters.get(line) ?? []).forEach((resume) => {
      resume();
    });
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
  return { waitForLine, lines, childExit };
};

const runWriterChild = async (script: string, root: string): Promise<void> => {
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const { waitForLine, lines, childExit } = connectWriterChild(child);
  await waitForLine("READY");
  const outDir = join(root, "concurrent-export");
  child.stdin.end("write\n");
  await waitForLine("A");
  const exporting = exportReport("concurrent", outDir);
  await Promise.all([waitForLine("B"), exporting]);
  await childExit;
  lines.close();

  const report = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    findings: readonly Finding[];
    files: readonly { path: string }[];
  };
  const summary = JSON.parse(await readFile(join(outDir, "summary.json"), "utf8")) as {
    counts: { files: number; findings: number };
  };
  assertConcurrentExport(outDir, report, summary);
};

const testUnreadableRequestSnapshot = async (unreadable: string | Uint8Array): Promise<void> => {
  const { root, dbPath } = await makeHome();
  recordScan(historyAt(dbPath), { id: "broken", excerpt: "masked" });
  setStoredRequestJson(dbPath, "broken", unreadable);
  const copyPath = join(root, "copy.db");
  openHistory(copyPath).close();
  const source = new DatabaseSync(dbPath);
  const destination = new DatabaseSync(copyPath);
  try {
    copyTableScanRows(source, destination, {
      table: "scans",
      scanId: "broken",
      reveal: false,
    });
    expect(destination.prepare("SELECT request_json FROM scans").get()).toMatchObject({
      request_json: null,
    });
  } finally {
    source.close();
    destination.close();
  }
  expect(storedRequestJson(dbPath, "broken")).toBe(String(unreadable));
};

const testRejectsInvalidUsage = async (): Promise<void> => {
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
  expect((await readdir(root)).toSorted((a, b) => a.localeCompare(b))).toEqual(["home"]);
};

const testRemovesStagingOnFailure = async (): Promise<void> => {
  const { root, dbPath } = await makeHome();
  const store = historyAt(dbPath);
  recordScan(store, { id: "failure", excerpt: "masked" });
  setField(reportControl, "failAfterWrite", true);
  const outDir = join(root, "failed-export");

  await expect(exportReport("failure", outDir)).rejects.toThrow("forced report writer failure");

  expect(existsSync(outDir)).toBe(false);
  expect((await readdir(root)).toSorted((a, b) => a.localeCompare(b))).toEqual(["home"]);
};

const testUsesBackupSnapshot = async (): Promise<void> => {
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
    .run(JSON.stringify({ padding: "p".repeat(24 * 1024 * 1024) }), "concurrent");
  raw.close();

  await runWriterChild(writerScriptOf(dbPath), root);
};

const testStripsRuntimeQueue = async (): Promise<void> => {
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
  assertQueueStripped(store, portable);
};

const testCarriesSchemaV12 = async (): Promise<void> => {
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
  assertStoredProgressV12(portable);
};

describe("exportReport", () => {
  it.each([
    "not json SECRET_PASS",
    '{"v":1,"note":"SECRET_PASS"}',
    new TextEncoder().encode("SECRET_PASS"),
  ])("exports the unreadable request snapshot %s as NULL", testUnreadableRequestSnapshot);

  it("rejects invalid usage metadata without publishing an export", testRejectsInvalidUsage);

  it(
    "removes staging output if report generation fails after writing files",
    testRemovesStagingOnFailure,
  );

  it(
    "uses one backup snapshot while another process writes groups A and B",
    testUsesBackupSnapshot,
  );
});

describe("portable findings.db schema", () => {
  it(
    "exports the selected scan without runtime queue receipts or pending requests",
    testStripsRuntimeQueue,
  );

  it("carries schema v12 with the progress snapshot", testCarriesSchemaV12);
});
