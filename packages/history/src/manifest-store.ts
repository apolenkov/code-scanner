// Immutable pre-dispatch path inventory and first-observed content hashes.

import type { DatabaseSync, SQLOutputValue } from "node:sqlite";

import type {
  HistoryStore,
  ScanManifestEntry,
  ScanManifestHash,
  ScanManifestPath,
} from "./history-store.js";
import type { RunLock } from "./run-lock.js";
import { inWriteTransaction } from "./run-lock.js";

const REGULAR_MODE = 0o10_0644;
const EXECUTABLE_MODE = 0o10_0755;
const SYMLINK_MODE = 0o12_0000;
const GITLINK_MODE = 0o16_0000;
const GIT_MODES = new Set([
  REGULAR_MODE,
  EXECUTABLE_MODE,
  SYMLINK_MODE,
  GITLINK_MODE,
]);
const SHA256_PATTERN = /^[a-f\d]{64}$/;

const assertPath = (path: string): void => {
  const segments = path.split("/");
  if (
    path.length === 0 ||
    path.startsWith("/") ||
    path.includes("\0") ||
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    throw new TypeError("history: invalid manifest path");
  }
};

const assertMode = (mode: number): void => {
  if (!Number.isInteger(mode) || !GIT_MODES.has(mode)) {
    throw new TypeError("history: invalid manifest mode");
  }
};

const assertSha256 = (sha256: string): void => {
  if (!SHA256_PATTERN.test(sha256)) {
    throw new TypeError("history: invalid manifest sha256");
  }
};

const prepareManifestStatements = (db: DatabaseSync) => ({
  scanState: db.prepare("SELECT manifest_complete FROM scans WHERE id = ?"),
  insertPath: db.prepare(
    "INSERT INTO scan_manifest (scan_id, path, mode) VALUES (?, ?, ?)",
  ),
  markComplete: db.prepare(
    "UPDATE scans SET manifest_complete = 1 WHERE id = ? AND manifest_complete = 0",
  ),
  fillHash: db.prepare(
    `UPDATE scan_manifest SET sha256 = ?
     WHERE scan_id = ? AND path = ? AND sha256 IS NULL`,
  ),
  readManifestEntry: db.prepare(
    `SELECT s.manifest_complete, m.path, m.mode, m.sha256
     FROM scans AS s
     LEFT JOIN scan_manifest AS m ON m.scan_id = s.id AND m.path = ?
     WHERE s.id = ?`,
  ),
  readManifest: db.prepare(
    `SELECT s.manifest_complete, m.path, m.mode, m.sha256
     FROM scans AS s
     LEFT JOIN scan_manifest AS m ON m.scan_id = s.id
     WHERE s.id = ?
     ORDER BY m.path LIMIT ?`,
  ),
});

type ManifestStatements = ReturnType<typeof prepareManifestStatements>;

interface ManifestCtx {
  readonly db: DatabaseSync;
  readonly stmts: ManifestStatements;
  readonly lock: RunLock;
}

const requireScan = (
  stmts: ManifestStatements,
  scanId: string,
): Record<string, unknown> => {
  const row = stmts.scanState.get(scanId);
  if (row === undefined) {
    throw new Error(`history: unknown scan ${JSON.stringify(scanId)}`);
  }
  return row;
};

const fencedRecordManifest = (
  ctx: ManifestCtx,
  scanId: string,
  entries: readonly ScanManifestPath[],
  owner?: string,
): void => {
  ctx.lock.assertOwner(owner, scanId);
  const row = requireScan(ctx.stmts, scanId);
  if (Number(row.manifest_complete) === 1) {
    throw new Error("history: scan manifest is already complete");
  }
  for (const entry of entries) {
    assertPath(entry.path);
    assertMode(entry.mode);
    ctx.stmts.insertPath.run(scanId, entry.path, entry.mode);
  }
  if (ctx.stmts.markComplete.run(scanId).changes !== 1) {
    throw new Error("history: could not complete scan manifest");
  }
};

const fencedRecordManifestHashes = (
  ctx: ManifestCtx,
  scanId: string,
  hashes: readonly ScanManifestHash[],
  owner?: string,
): void => {
  ctx.lock.assertOwner(owner, scanId);
  if (Number(requireScan(ctx.stmts, scanId).manifest_complete) !== 1) {
    throw new Error("history: scan manifest is not complete");
  }
  for (const hash of hashes) {
    assertPath(hash.path);
    assertSha256(hash.sha256);
    ctx.stmts.fillHash.run(hash.sha256, scanId, hash.path);
  }
};

const entryFromRow = (
  row: Record<string, SQLOutputValue>,
): ScanManifestEntry | undefined =>
  row.path === null || row.path === undefined
    ? undefined
    : {
        path: String(row.path),
        mode: Number(row.mode),
        ...(row.sha256 === null || row.sha256 === undefined
          ? {}
          : { sha256: String(row.sha256) }),
      };

const readManifestEntries = (
  ctx: ManifestCtx,
  scanId: string,
  limit?: number,
): readonly ScanManifestEntry[] | undefined => {
  const rows = ctx.stmts.readManifest.all(scanId, limit ?? -1);
  const first = rows[0];
  if (first === undefined || Number(first.manifest_complete) !== 1) {
    return undefined;
  }
  const entries: ScanManifestEntry[] = [];
  for (const row of rows) {
    const entry = entryFromRow(row);
    if (entry !== undefined) {
      entries.push(entry);
    }
  }
  return entries;
};

const readManifestEntry = (
  ctx: ManifestCtx,
  scanId: string,
  path: string,
): ScanManifestEntry | null | undefined => {
  const row = ctx.stmts.readManifestEntry.get(path, scanId);
  if (row === undefined || Number(row.manifest_complete) !== 1) {
    return undefined;
  }
  return entryFromRow(row) ?? null;
};

export const createManifestStore = (
  db: DatabaseSync,
  lock: RunLock,
): Pick<
  HistoryStore,
  "recordManifest" | "recordManifestHashes" | "manifest" | "manifestEntry"
> => {
  const ctx: ManifestCtx = {
    db,
    stmts: prepareManifestStatements(db),
    lock,
  };
  return {
    recordManifest: (scanId, entries, owner) =>
      inWriteTransaction(db, () =>
        fencedRecordManifest(ctx, scanId, entries, owner),
      ),
    recordManifestHashes: (scanId, hashes, owner) =>
      inWriteTransaction(db, () =>
        fencedRecordManifestHashes(ctx, scanId, hashes, owner),
      ),
    manifest: (scanId, limit) => readManifestEntries(ctx, scanId, limit),
    manifestEntry: (scanId, path) => readManifestEntry(ctx, scanId, path),
  };
};
