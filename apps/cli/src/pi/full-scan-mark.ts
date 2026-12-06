// Insurance for `pi.pinFromEndpoint` (ADR 0023): the cache cannot see swapped
// weights inside the same build, only a full scan with --no-cache can. The
// scanner remembers when the last successful one finished and warns in
// preflight when it is older than 35 days. It never runs or blocks anything.

import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { defaultHistoryPath } from "@codescan/history";

const MAX_AGE_DAYS = 35;
const DAY_MS = 86_400_000;
const MAX_AGE_MS = MAX_AGE_DAYS * DAY_MS;
/** "2026-10-06" — the date half of an ISO timestamp. */
const ISO_DATE_LENGTH = 10;
/** The mark is scanner state, not a secret, but it lives beside the history
 * database and keeps that directory's private mode. */
const FILE_MODE = 0o600;
const FILE = "pi-full-scan.json";

/** The one-line warning, or undefined when the last full scan is recent
 * enough. No pin values, keys or addresses go into it. */
export const staleFullScanNote = (
  now: number,
  mark: number | undefined,
): string | undefined => {
  if (mark !== undefined && now - mark <= MAX_AGE_MS) return undefined;
  const last =
    mark === undefined
      ? "none recorded"
      : `last ${new Date(mark).toISOString().slice(0, ISO_DATE_LENGTH)}`;
  return `pi pins: no full scan with --no-cache in the last ${MAX_AGE_DAYS} days (${last}); stale pi verdicts may be served from the cache`;
};

/** Unreadable or malformed file reads as "no mark". */
export const readFullScanMark = async (
  dir: string,
): Promise<number | undefined> => {
  try {
    const { at } = JSON.parse(await readFile(join(dir, FILE), "utf8")) as {
      at?: unknown;
    };
    return typeof at === "number" && Number.isFinite(at) ? at : undefined;
  } catch {
    return undefined;
  }
};

export const writeFullScanMark = async (
  dir: string,
  now: number,
): Promise<void> => {
  await mkdir(dir, { recursive: true });
  const path = join(dir, FILE);
  await writeFile(path, JSON.stringify({ at: now }), { mode: FILE_MODE });
  await chmod(path, FILE_MODE);
};

/** The central data dir (next to history.db), as the cache dir resolves it. */
export const fullScanDir = (env: NodeJS.ProcessEnv): string =>
  dirname(env.CODESCAN_HISTORY_PATH ?? defaultHistoryPath());
