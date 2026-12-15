import type { DatabaseSync } from "node:sqlite";

import type { DetectorId } from "@codescan/core";

import { fileFromRow } from "../history-contract/history-rows.js";
import type {
  GroupStreamStatus,
  HistoryFileRow,
  ScanRecord,
} from "../history-contract/history-store.js";
import type { RunLock } from "../row-codecs/run-lock.js";
import type { FileWriteStatements } from "./file-write-statements.js";

/** Statements and collaborators one method body needs. */
export interface FileWritesCtx {
  readonly db: DatabaseSync;
  readonly stmts: FileWriteStatements;
  readonly lock: RunLock;
  readonly requireScan: (scanId: string) => ScanRecord;
}

export interface FileStateInput {
  readonly scanId: string;
  readonly path: string;
  readonly groupSha256?: string;
}

/** Prior stream outcomes merge only within the same content version;
 * changed bytes start with no prior coverage. Read-phase writes omit
 * groupSha256 because they preserve the known version. */
export const fileState = (
  ctx: FileWritesCtx,
  input: FileStateInput,
): {
  prior: HistoryFileRow | undefined;
  streams: Map<DetectorId, GroupStreamStatus>;
} => {
  const row = ctx.stmts.fileByPath.get(input.scanId, input.path);
  const prior = row === undefined ? undefined : fileFromRow(row);
  const priorStreams =
    prior === undefined || (input.groupSha256 !== undefined && prior.sha256 !== input.groupSha256)
      ? []
      : prior.streams;
  return { prior, streams: new Map(priorStreams) };
};

export interface PathVersion {
  readonly scanId: string;
  readonly path: string;
  readonly sha256: string;
}

/** "Findings already cover this path under the version being written".
 * A flagged row proves nothing by itself once files.sha256 is
 * latest-wins — the probe must be against the sha the row is about to
 * carry: group.sha256 for a group emission, the kept prior sha for a
 * read-phase row (the file was not read, its version did not move). */
export const storedFlagged = (ctx: FileWritesCtx, input: PathVersion): boolean =>
  ctx.stmts.pathFlagged.get(input.scanId, input.path, input.sha256)?.has === 1;
