import { chmod, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  defaultHistoryPath,
  HISTORY_SCHEMA_VERSION,
  openHistory,
  rollbackQuietly,
} from "@codescan/history";

import { defineErrorType } from "../../args/error-type.js";
import { copyTableScanRows } from "./export-rows.js";

const FILE_MODE = 0o600;

type ReportExportErrorCode =
  "scan-not-found" | "export-metadata-invalid" | "export-destination-exists";

export interface ReportExportError extends Error {
  readonly name: "ReportExportError";
  readonly code: ReportExportErrorCode;
}

export const ReportExportError = defineErrorType<
  [code: ReportExportErrorCode, message: string],
  ReportExportError
>("ReportExportError", ([code, message], make) => Object.assign(make(message), { code }));

interface TableSchema {
  readonly name: string;
  readonly sql: string;
}

const compareTables = (left: TableSchema, right: TableSchema): number => {
  if (left.name === "scans") return -1;
  if (right.name === "scans") return 1;
  return left.name.localeCompare(right.name);
};

const tableSchemas = (source: DatabaseSync): readonly TableSchema[] =>
  source
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .filter((row) => typeof row.sql === "string")
    .map((row) => ({ name: String(row.name), sql: String(row.sql) }))
    .sort(compareTables);

const indexStatements = (source: DatabaseSync): readonly string[] =>
  source
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name")
    .all()
    .map((row) => String(row.sql));

const assertIntegrity = (destination: DatabaseSync): void => {
  const integrity = destination.prepare("PRAGMA integrity_check").get()?.integrity_check;
  if (integrity !== "ok") throw new Error("export: portable findings.db failed integrity check");
};

interface CopySelectedInput {
  readonly source: DatabaseSync;
  readonly destination: DatabaseSync;
  readonly scanId: string;
  readonly reveal: boolean;
}

const copySelectedRows = ({ source, destination, scanId, reveal }: CopySelectedInput): void => {
  const tables = tableSchemas(source);
  const indexes = indexStatements(source);
  destination.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = DELETE; BEGIN");
  try {
    tables.forEach((table) => {
      destination.exec(table.sql);
    });
    tables
      .filter((table) => table.name !== "run_lock" && table.name !== "queued_scans")
      .forEach((table) => {
        copyTableScanRows(source, destination, {
          table: table.name,
          scanId,
          reveal,
        });
      });
    indexes.forEach((sql) => {
      destination.exec(sql);
    });
    destination.exec(`PRAGMA user_version = ${String(HISTORY_SCHEMA_VERSION)}; COMMIT`);
  } catch (error) {
    rollbackQuietly(destination, error);
    throw error;
  }
  assertIntegrity(destination);
};

const makePrivateFile = async (path: string): Promise<void> => {
  const file = await open(path, "wx", FILE_MODE);
  await file.close();
};

const assertSnapshotSchema = (snapshot: DatabaseSync): void => {
  if (
    Number(snapshot.prepare("PRAGMA user_version").get()?.user_version) !== HISTORY_SCHEMA_VERSION
  ) {
    throw new Error("export: unsupported history schema version");
  }
};

const copySnapshotIntoPortable = (
  snapshotPath: string,
  portablePath: string,
  scanId: string,
): void => {
  const snapshot = new DatabaseSync(snapshotPath, { readOnly: true });
  try {
    assertSnapshotSchema(snapshot);
    const scan = snapshot.prepare("SELECT reveal FROM scans WHERE id = ?").get(scanId);
    if (scan === undefined) {
      throw new ReportExportError("scan-not-found", "history: scan not found");
    }
    const destination = new DatabaseSync(portablePath);
    try {
      copySelectedRows({
        source: snapshot,
        destination,
        scanId,
        reveal: Number(scan.reveal) === 1,
      });
    } finally {
      destination.close();
    }
  } finally {
    snapshot.close();
  }
};

export interface CreatePortableHistoryInput {
  readonly scanId: string;
  readonly stagingDir: string;
  readonly scratchDir: string;
  readonly historyPath?: string | undefined;
}

export const createPortableHistory = async ({
  scanId,
  stagingDir,
  scratchDir,
  historyPath = defaultHistoryPath(),
}: CreatePortableHistoryInput): Promise<string> => {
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

export const persistPortableSummary = (dbPath: string, scanId: string, summary: unknown): void => {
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
  await Promise.all(
    (["-wal", "-shm"] as const).map((suffix) => rm(`${path}${suffix}`, { force: true })),
  );
  await chmod(path, FILE_MODE);
};
