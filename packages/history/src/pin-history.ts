// Path-safety validation and pinning for the history database. openHistory
// validates objects before read-only preflight, pins before the writable
// SQLite open and repins sidecars after it. lstat is required: existsSync lets a
// dangling symlink through — and the create-open carries O_NOFOLLOW so a
// link swapped in after the lstat is still refused, with O_NONBLOCK so a
// swapped-in FIFO fails ENXIO instead of blocking forever.

import {
  chmodSync,
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
} from "node:fs";
import { dirname } from "node:path";

const DB_DIR_MODE = 0o700;
const DB_FILE_MODE = 0o600;
const SIDECAR_SUFFIXES = ["-wal", "-shm"] as const;

/** Rejects a symlink or wrong-type path before SQLite touches it —
 * lstat, not existsSync, so a dangling symlink still reads as a link and
 * is refused instead of being created at its target. */
const requireRegularFile = (label: string, path: string): void => {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat !== undefined && (stat.isSymbolicLink() || !stat.isFile())) {
    throw new Error(`history: unsafe ${label} ${JSON.stringify(path)}`);
  }
};

/** Reject unsafe objects without changing permissions. This runs before
 * read-only preflight so a symlinked directory, database or sidecar is
 * never followed by SQLite; non-regular files such as FIFOs are refused. */
export const validateHistoryPath = (dbPath: string): void => {
  const dir = dirname(dbPath);
  const dirStat = lstatSync(dir, { throwIfNoEntry: false });
  if (
    dirStat !== undefined &&
    (dirStat.isSymbolicLink() || !dirStat.isDirectory())
  ) {
    throw new Error(
      `history: unsafe database directory ${JSON.stringify(dir)}`,
    );
  }
  requireRegularFile("database file", dbPath);
  for (const suffix of SIDECAR_SUFFIXES) {
    requireRegularFile("database sidecar", `${dbPath}${suffix}`);
  }
};

/** Apply permission pinning only after the original-state preflight. */
export const pinHistoryFile = (dbPath: string): void => {
  validateHistoryPath(dbPath);
  const dir = dirname(dbPath);
  mkdirSync(dir, { recursive: true, mode: DB_DIR_MODE });
  chmodSync(dir, DB_DIR_MODE);
  // openSync creates the file 0600 when absent (mode applies at
  // creation); O_NOFOLLOW rejects a symlink swapped in after the lstat,
  // O_NONBLOCK turns a swapped-in FIFO into ENXIO instead of a hang —
  // and the chmod pins a pre-existing db file either way.
  closeSync(
    openSync(
      dbPath,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_APPEND |
        constants.O_NOFOLLOW |
        constants.O_NONBLOCK,
      DB_FILE_MODE,
    ),
  );
  chmodSync(dbPath, DB_FILE_MODE);
};

/** Re-pin the WAL sidecars SQLite just created or reused — a leftover
 * from a dirty close keeps its old mode until touched. */
export const repinSidecars = (dbPath: string): void => {
  for (const suffix of SIDECAR_SUFFIXES) {
    const sidecar = `${dbPath}${suffix}`;
    // lstat: a symlinked sidecar must not drag the chmod onto its target —
    // only real files get re-pinned.
    if (lstatSync(sidecar, { throwIfNoEntry: false })?.isFile()) {
      chmodSync(sidecar, DB_FILE_MODE);
    }
  }
};
