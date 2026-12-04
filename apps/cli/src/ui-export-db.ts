import { chmod, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  defaultHistoryPath,
  HISTORY_SCHEMA_VERSION,
  openHistory,
  rollbackQuietly,
} from "@codescan/history";

import { copyTableScanRows } from "./ui-export-rows.js";

const FILE_MODE = 0o600;

type ReportExportErrorCode =
  "scan-not-found" | "export-metadata-invalid" | "export-destination-exists";

export class ReportExportError extends Error {
  constructor(
    readonly code: ReportExportErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ReportExportError";
  }
}

interface TableSchema {
  readonly name: string;
  readonly sql: string;
}

const tableSchemas = (source: DatabaseSync): readonly TableSchema[] =>
  source
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .filter((row) => typeof row.sql === "string")
    .map((row) => ({ name: String(row.name), sql: String(row.sql) }))
    .sort((left, right) =>
      left.name === "scans"
        ? -1
        : right.name === "scans"
          ? 1
          : left.name.localeCompare(right.name),
    );

const indexStatements = (source: DatabaseSync): readonly string[] =>
  source
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name",
    )
    .all()
    .map((row) => String(row.sql));

const copySelectedRows = (
  source: DatabaseSync,
  destination: DatabaseSync,
  scanId: string,
  reveal: boolean,
): void => {
  const tables = tableSchemas(source);
  const indexes = indexStatements(source);
  destination.exec(
    "PRAGMA foreign_keys = ON; PRAGMA journal_mode = DELETE; BEGIN",
  );
  try {
    for (const table of tables) destination.exec(table.sql);
    for (const table of tables) {
      if (table.name !== "run_lock" && table.name !== "queued_scans") {
        copyTableScanRows(source, destination, {
          table: table.name,
          scanId,
          reveal,
        });
      }
    }
    for (const sql of indexes) destination.exec(sql);
    destination.exec(`PRAGMA user_version = ${HISTORY_SCHEMA_VERSION}; COMMIT`);
  } catch (error) {
    rollbackQuietly(destination, error);
    throw error;
  }
  const integrity = destination
    .prepare("PRAGMA integrity_check")
    .get()?.integrity_check;
  if (integrity !== "ok")
    throw new Error("export: portable findings.db failed integrity check");
};

const makePrivateFile = async (path: string): Promise<void> => {
  const file = await open(path, "wx", FILE_MODE);
  await file.close();
};

const copySnapshotIntoPortable = (
  snapshotPath: string,
  portablePath: string,
  scanId: string,
): void => {
  const snapshot = new DatabaseSync(snapshotPath, { readOnly: true });
  try {
    if (
      Number(snapshot.prepare("PRAGMA user_version").get()?.user_version) !==
      HISTORY_SCHEMA_VERSION
    ) {
      throw new Error("export: unsupported history schema version");
    }
    const scan = snapshot
      .prepare("SELECT reveal FROM scans WHERE id = ?")
      .get(scanId);
    if (scan === undefined) {
      throw new ReportExportError("scan-not-found", "history: scan not found");
    }
    const destination = new DatabaseSync(portablePath);
    try {
      copySelectedRows(
        snapshot,
        destination,
        scanId,
        Number(scan.reveal) === 1,
      );
    } finally {
      destination.close();
    }
  } finally {
    snapshot.close();
  }
};

export const createPortableHistory = async (
  scanId: string,
  stagingDir: string,
  scratchDir: string,
  historyPath = defaultHistoryPath(),
): Promise<string> => {
  const snapshotPath = join(scratchDir, "snapshot.db");
  const portablePath = join(stagingDir, "findings.db");
  await makePrivateFile(snapshotPath);
  await makePrivateFile(portablePath);
  const source = openHistory(historyPath);
  try {
    await source.backupTo(snapshotPath);
  } finally {
    source.close();
  }
  copySnapshotIntoPortable(snapshotPath, portablePath, scanId);
  return portablePath;
};

export const persistPortableSummary = (
  dbPath: string,
  scanId: string,
  summary: unknown,
): void => {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare("UPDATE scans SET summary_json = ? WHERE id = ?").run(
      JSON.stringify(summary),
      scanId,
    );
  } finally {
    db.close();
  }
};

export const finalizePortableHistory = async (path: string): Promise<void> => {
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  } finally {
    db.close();
  }
  for (const suffix of ["-wal", "-shm"] as const) {
    await rm(`${path}${suffix}`, { force: true });
  }
  await chmod(path, FILE_MODE);
};
