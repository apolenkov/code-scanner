// Orphan sweep for gitleaks temp dirs. A scan removes its private dir in
// `finally`, but SIGKILL/SIGTERM/a crash skips that and leaves the plaintext
// report (--redact=0) behind. Each new scan clears such leftovers first: a
// dir whose owner PID is gone goes at once, legacy PID-less dirs by age.

import { EventEmitter } from "node:events";
import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { ScanDiagnostic } from "@codescan/core";

export const TEMP_PREFIX = "code-scanner-gitleaks-";
/** `<prefix>[<pid>-]<6 mkdtemp chars>`; the PID-less form is what versions
 * before the PID suffix created. Anything else is not ours. */
const TEMP_NAME = /^code-scanner-gitleaks-(?:(\d+)-)?[A-Za-z0-9]{6}$/u;

const MS_PER_SECOND = 1000;
const SECONDS_PER_HOUR = 3600;
/** Age gate for PID-less legacy dirs and for dirs carrying this process's
 * own PID (a scan between mkdtemp and markLiveTempDir). A live scan in
 * ANOTHER process is protected by its PID, not by age: a stalled or
 * suspended scan can idle past any threshold, and removing its dir would
 * silently turn the scan into a false "clean". */
const STALE_TEMP_AGE_MS = SECONDS_PER_HOUR * MS_PER_SECOND;

/** Dirs of scans running in THIS process: our own PID is always alive, so
 * this registry (not the PID) tells a live scan from a leftover of a
 * recycled PID. */
const liveDirs = new EventEmitter();

const liveDirOf = (listener: (...args: readonly unknown[]) => void): string =>
  (listener as () => string)();

const liveDirListeners = (): readonly string[] =>
  liveDirs.listeners("live").map((listener) => liveDirOf(listener));

/** Also exported from the package so the CLI tests can register a real dir
 * for the forced-exit cleanup. */
export const markLiveTempDir = (dir: string): void => {
  if (!liveDirListeners().includes(dir)) {
    liveDirs.on("live", () => dir);
  }
};
export const unmarkLiveTempDir = (dir: string): void => {
  const match = liveDirs.listeners("live").find((listener) => liveDirOf(listener) === dir);
  if (match !== undefined) {
    liveDirs.off("live", match);
  }
};

/** Emergency path of a forced exit (any repeated stop signal, `scan` or
 * `ui`): the async `finally` cleanup will never run, so remove this
 * process's registered dirs synchronously. Never throws; rmSync is safe
 * inside a signal handler. The retries cover a pool worker still writing
 * into the dir while the exit races it (ENOTEMPTY/EBUSY). */
export const removeLiveTempDirsSync = (): void => {
  const dirs = liveDirListeners();
  liveDirs.removeAllListeners("live");
  dirs.forEach((dir) => {
    try {
      rmSync(dir, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 50,
      });
    } catch {
      // Best effort: the next scan's sweep retries once the PID is gone.
    }
  });
};

/** Only ESRCH proves the process is gone; EPERM (other user) or any other
 * error keeps the dir. */
const processIsGone = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
};

/** A dead owner PID is enough on its own: the plaintext report of a killed
 * scan should not wait an hour. Known limit: the check is only as good as
 * the PID. A recycled PID keeps the dir (safe direction, the next sweep
 * after that process exits removes it); a scan in another PID namespace
 * sharing this tmpdir (containers) looks dead and would be swept. */
const ownedByDeadScan = (path: string, pidText: string | undefined, stale: boolean): boolean => {
  if (pidText === undefined) return stale; // legacy name: age is the only gate
  const pid = Number(pidText);
  return pid === process.pid ? stale && !liveDirListeners().includes(path) : processIsGone(pid);
};

/** True when removing the entry failed. */
interface SweepEntryInput {
  readonly path: string;
  readonly pidText: string | undefined;
  readonly cutoff: number;
  readonly uid: number | undefined;
}

const sweepEntry = ({ path, pidText, cutoff, uid }: SweepEntryInput): boolean => {
  try {
    // lstat: a symlink reports isDirectory() === false, so it is skipped.
    const stat = lstatSync(path);
    if (
      stat.isDirectory() &&
      (uid === undefined || stat.uid === uid) &&
      ownedByDeadScan(path, pidText, stat.mtimeMs < cutoff)
    ) {
      rmSync(path, { recursive: true, force: true });
    }
    return false;
  } catch (error) {
    // Already gone (a concurrent sweep) is the goal, not a failure.
    return (error as NodeJS.ErrnoException).code !== "ENOENT";
  }
};

const listOurs = (base: string): readonly (readonly [string, string | undefined])[] => {
  try {
    return readdirSync(base).flatMap((name) => {
      const match = TEMP_NAME.exec(name);
      return match === null ? [] : [[join(base, name), match[1]] as const];
    });
  } catch {
    // Unreadable base dir: nothing to sweep; mkdtemp reports the real error.
    return [];
  }
};

/** Removes stale, own, real directories of dead scans under `base`.
 * Returns how many could not be removed; never throws. `uid` is injectable
 * for tests; without `getuid` (Windows) the per-user tmpdir is the boundary. */
export const sweepStaleTempDirs = (
  base: string,
  uid: number | undefined = process.getuid?.(),
): number => {
  const cutoff = Date.now() - STALE_TEMP_AGE_MS;
  return listOurs(base).filter(([path, pidText]) => sweepEntry({ path, pidText, cutoff, uid }))
    .length;
};

/** Diagnostic-only code: temp-dir removal failed after the result was
 * already decided — it must never replace the primary outcome. The message
 * is fixed text: no paths, no counts, no advice. */
const DIAG_CLEANUP = "oss-gitleaks-cleanup";

export const cleanupDiagnostics = (
  ownRemoved: boolean,
  staleFailed: number,
): readonly ScanDiagnostic[] =>
  ownRemoved && staleFailed === 0
    ? []
    : [{ code: DIAG_CLEANUP, message: "temp files could not be cleaned" }];
