// Row-level copy for the portable findings.db: per-table SELECT → INSERT
// with per-cell redaction (summary subset, run detail, reveal excerpts).

import type { SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { DatabaseSync } from "node:sqlite";

import { hasUserinfoQueryOrFragment, isRecord } from "@codescan/core";
import { decodeScanSummary } from "@codescan/history";

const safeNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;

const safeSummarySubset = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const { usage, timings, pi, piGate } = decodeScanSummary(parsed);
    const durationMs = safeNumber(parsed.durationMs);
    const portablePi =
      pi?.piCoverage !== undefined && pi.piProvenance !== undefined
        ? { piCoverage: pi.piCoverage, piProvenance: pi.piProvenance }
        : undefined;
    return JSON.stringify({
      ...(durationMs === undefined ? {} : { durationMs }),
      ...(usage === undefined ? {} : { usage }),
      ...(timings === undefined ? {} : { timings }),
      ...(portablePi === undefined ? {} : { pi: portablePi }),
      ...(piGate === undefined ? {} : { piGate }),
    });
  } catch {
    return null;
  }
};

/** Older histories stored the gate address verbatim, userinfo, query and
 * fragment included. Only the exported copy is scrubbed; the source row
 * stays as written because the resume fingerprint reads it. */
const scrubbedGateUrl = (url: string): string => {
  if (!URL.canParse(url)) return "<unparseable endpoint>";
  const parsed = new URL(url);
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";
  return parsed.href;
};

const safeRequestJson = (raw: string): string => {
  try {
    const parsed: unknown = JSON.parse(raw);
    const gate = isRecord(parsed) ? parsed.piGate : undefined;
    if (!isRecord(gate) || typeof gate.url !== "string") return raw;
    if (URL.canParse(gate.url) && !hasUserinfoQueryOrFragment(gate.url)) {
      return raw;
    }
    return JSON.stringify({
      ...(parsed as Record<string, unknown>),
      piGate: { ...gate, url: scrubbedGateUrl(gate.url) },
    });
  } catch {
    return raw;
  }
};

const quoteId = (value: string): string => `"${value.replaceAll('"', '""')}"`;

type Cell = SQLOutputValue | undefined;

/** Per-cell redaction by `table.column`; every other cell is copied as is. */
const REDACTIONS: Readonly<
  Record<string, (cell: Cell, reveal: boolean) => Cell>
> = {
  "scans.summary_json": (cell) => safeSummarySubset(cell),
  "scans.request_json": (cell) =>
    typeof cell === "string" ? safeRequestJson(cell) : cell,
  "scan_runs.detail_json": () => null,
  "findings.excerpt_masked": (cell, reveal) => (reveal ? "…" : cell),
};

const exportColumnValue = (
  table: string,
  column: string,
  reveal: boolean,
  row: Record<string, SQLOutputValue>,
): SQLInputValue => {
  const redact = REDACTIONS[`${table}.${column}`];
  const value =
    redact === undefined ? row[column] : redact(row[column], reveal);
  if (value === undefined)
    throw new Error(`export: missing ${table}.${column}`);
  return value;
};

const rowFilter = (
  table: string,
  columns: readonly string[],
): string | undefined =>
  table === "scans"
    ? "id"
    : columns.includes("scan_id")
      ? "scan_id"
      : undefined;

interface TableCopy {
  readonly table: string;
  readonly scanId: string;
  readonly reveal: boolean;
}

const copyRowsForTable = (
  source: DatabaseSync,
  destination: DatabaseSync,
  { table, scanId, reveal }: TableCopy,
  columns: readonly string[],
  filterColumn: string,
): void => {
  const quotedTable = quoteId(table);
  const quotedColumns = columns.map(quoteId).join(", ");
  const placeholders = columns.map(() => "?").join(", ");
  const insert = destination.prepare(
    `INSERT INTO ${quotedTable} (${quotedColumns}) VALUES (${placeholders})`,
  );
  const rows = source
    .prepare(`SELECT * FROM ${quotedTable} WHERE ${quoteId(filterColumn)} = ?`)
    .all(scanId);
  for (const row of rows) {
    insert.run(
      ...columns.map((column) => exportColumnValue(table, column, reveal, row)),
    );
  }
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
  copyRowsForTable(source, destination, copy, columns, filter);
};
