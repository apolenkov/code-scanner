// Row-level copy for the portable findings.db: per-table SELECT → INSERT
// with per-cell redaction (summary subset, run detail, reveal excerpts).

import type { SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { DatabaseSync } from "node:sqlite";

import { isRecord } from "@codescan/core";
import { decodeScanRequest, decodeScanSummary, requestJsonOf } from "@codescan/history";

const safeNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

const portablePiOf = (
  pi: ReturnType<typeof decodeScanSummary>["pi"],
): { piCoverage: unknown; piProvenance: unknown } | undefined => {
  if (pi?.piCoverage === undefined || pi.piProvenance === undefined) return undefined;
  return { piCoverage: pi.piCoverage, piProvenance: pi.piProvenance };
};

const summarySubsetOf = (parsed: Record<string, unknown>): string => {
  const { usage, timings, pi } = decodeScanSummary(parsed);
  const durationMs = safeNumber(parsed.durationMs);
  const portablePi = portablePiOf(pi);
  return JSON.stringify({
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(usage === undefined ? {} : { usage }),
    ...(timings === undefined ? {} : { timings }),
    ...(portablePi === undefined ? {} : { pi: portablePi }),
  });
};

const safeSummarySubset = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? summarySubsetOf(parsed) : null;
  } catch {
    return null;
  }
};

/** The exported snapshot is rebuilt from the known fields only, so nothing
 * else a stored row carries reaches the portable copy; an unreadable snapshot
 * is exported as NULL. The source row stays as written. */
const safeRequestJson = (raw: string): string | null => {
  try {
    const request = decodeScanRequest(JSON.parse(raw), "scans.request_json");
    return requestJsonOf(request);
  } catch {
    return null;
  }
};

const quoteId = (value: string): string => `"${value.replaceAll('"', '""')}"`;

type Cell = SQLOutputValue | undefined;

/** Per-cell redaction by `table.column`; every other cell is copied as is. */
const REDACTIONS: Readonly<Record<string, (cell: Cell, reveal: boolean) => Cell>> = {
  "scans.summary_json": (cell) => safeSummarySubset(cell),
  "scans.request_json": (cell) => (typeof cell === "string" ? safeRequestJson(cell) : null),
  "scan_runs.detail_json": () => null,
  "findings.excerpt_masked": (cell, reveal) => (reveal ? "…" : cell),
};

interface ColumnValueInput {
  readonly table: string;
  readonly column: string;
  readonly reveal: boolean;
  readonly row: Record<string, SQLOutputValue>;
}

const exportColumnValue = ({ table, column, reveal, row }: ColumnValueInput): SQLInputValue => {
  const redact = REDACTIONS[`${table}.${column}`];
  const value = redact === undefined ? row[column] : redact(row[column], reveal);
  if (value === undefined) throw new Error(`export: missing ${table}.${column}`);
  return value;
};

const rowFilter = (table: string, columns: readonly string[]): string | undefined => {
  if (table === "scans") return "id";
  if (columns.includes("scan_id")) return "scan_id";
  return undefined;
};

interface TableCopy {
  readonly table: string;
  readonly scanId: string;
  readonly reveal: boolean;
}

interface CopyRowsInput {
  readonly source: DatabaseSync;
  readonly destination: DatabaseSync;
  readonly copy: TableCopy;
  readonly columns: readonly string[];
  readonly filterColumn: string;
}

const copyRowsForTable = ({
  source,
  destination,
  copy,
  columns,
  filterColumn,
}: CopyRowsInput): void => {
  const quotedTable = quoteId(copy.table);
  const quotedColumns = columns.map(quoteId).join(", ");
  const placeholders = columns.map(() => "?").join(", ");
  const insert = destination.prepare(
    `INSERT INTO ${quotedTable} (${quotedColumns}) VALUES (${placeholders})`,
  );
  const rows = source
    .prepare(`SELECT * FROM ${quotedTable} WHERE ${quoteId(filterColumn)} = ?`)
    .all(copy.scanId);
  rows.forEach((row) => {
    insert.run(
      ...columns.map((column) =>
        exportColumnValue({ table: copy.table, column, reveal: copy.reveal, row }),
      ),
    );
  });
};

/** Copies one table's rows for the scan, when the table carries a scan
 * filter column at all (junction tables without one are skipped). */
export const copyTableScanRows = (
  source: DatabaseSync,
  destination: DatabaseSync,
  copy: TableCopy,
): void => {
  const { table } = copy;
  const columns = source
    .prepare(`PRAGMA table_info(${quoteId(table)})`)
    .all()
    .map((row) => String(row.name));
  const filter = rowFilter(table, columns);
  if (filter === undefined) return;
  copyRowsForTable({ source, destination, copy, columns, filterColumn: filter });
};
