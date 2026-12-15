// Write path for files/findings/groups_done (spec dashboard-history).
// Every public method is one BEGIN IMMEDIATE transaction with
// the ownership check inside it — a stolen lock can never interleave
// between the guard and the guarded writes.
//
// Content versioning: findings are stamped with the emitting group's
// sha256 (group_sha256 — part of the PK, so a finding re-found under
// changed bytes is a NEW row, never swallowed by INSERT OR IGNORE), and
// files.sha256 is latest-wins. "Findings cover this path" is therefore
// probed against the version being written: a re-checked path whose
// bytes changed keeps no stale flag, while a same-version replay still
// converges to flagged.
// Statements live in file-write-statements.ts, the method bodies in
// file-writes.impl.ts — this factory only wires them together.

import type { DatabaseSync } from "node:sqlite";

import type { HistoryStore, ScanRecord } from "../history-contract/history-store.js";
import type { RunLock } from "../row-codecs/run-lock.js";
import { prepareFileWriteStatements } from "./file-write-statements.js";
import { fileWritesApi } from "./file-writes.impl.js";

interface FileWritesDeps {
  readonly lock: RunLock;
  readonly requireScan: (scanId: string) => ScanRecord;
}

export const createFileWrites = (
  db: DatabaseSync,
  deps: FileWritesDeps,
): Pick<HistoryStore, "recordGroup" | "recordReadVerdicts" | "mergeStreamSkipped"> =>
  fileWritesApi({
    db,
    stmts: prepareFileWriteStatements(db),
    lock: deps.lock,
    requireScan: deps.requireScan,
  });
