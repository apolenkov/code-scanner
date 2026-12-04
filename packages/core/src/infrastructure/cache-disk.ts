// Shared disk plumbing for the cache adapters. Both stores — findings
// and gate decisions — write the same shape: a JSON envelope under a
// sha256-keyed file, fsynced through an exclusive temp path and atomically
// renamed, next to a catch-all .gitignore that keeps the cache directory
// out of the scanned repo even if the directory lives inside it.

import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import {
  access,
  chmod,
  mkdir,
  open,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

const CACHE_FILE_MODE = 0o600;
const CACHE_DIR_MODE = 0o700;
const CACHE_FILE_SUFFIX = ".json";

const GITIGNORE_NAME = ".gitignore";
const GITIGNORE_CONTENTS = "*\n";

/** Cache keys are cacheKey output (sha256-hex). Strict checking closes
 * path escape via an arbitrary key ("../x"). */
const CACHE_KEY_PATTERN = /^[0-9a-f]{64}$/;

/** key → cache file under dir; strict shape check closes path
 * escape via an arbitrary key ("../x"). */
export const fileFor = (dir: string, key: string): string => {
  if (!CACHE_KEY_PATTERN.test(key)) {
    throw new Error(`cache: invalid key shape ${JSON.stringify(key)}`);
  }
  return join(dir, `${key}${CACHE_FILE_SUFFIX}`);
};

/** Atomic JSON write shared by both stores: an exclusive temp file,
 * fsync, then rename — a killed run never leaves a torn envelope. */
export const writeJsonAtomic = async (
  target: string,
  payload: unknown,
): Promise<void> => {
  const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`;
  // eslint-disable-next-line no-restricted-syntax -- cleared after close to avoid double-closing on cleanup
  let handle: FileHandle | undefined;
  // eslint-disable-next-line no-restricted-syntax -- true only after this writer creates the exclusive temporary file
  let created = false;
  try {
    // `wx` makes the temporary path exclusive. Cleanup only runs after
    // this writer created the file, so a collision never unlinks another
    // writer's path.
    handle = await open(tmp, "wx", CACHE_FILE_MODE);
    created = true;
    await handle.chmod(CACHE_FILE_MODE);
    await handle.writeFile(JSON.stringify(payload), "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(tmp, target);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    if (created) {
      await unlink(tmp).catch(() => undefined);
    }
    throw error;
  }
};

const ensureGitignore = async (dir: string): Promise<void> => {
  const gitignore = join(dir, GITIGNORE_NAME);
  const exists = await access(gitignore, constants.F_OK).then(
    () => true,
    () => false,
  );
  if (!exists) {
    await writeFile(gitignore, GITIGNORE_CONTENTS, {
      encoding: "utf8",
      mode: CACHE_FILE_MODE,
    });
  }
};

/** Receives operator-facing cache notices (never fatal to the scan). */
export type CacheWarn = (message: string) => void;

/** Forward each distinct notice once per store: every flush re-checks the dir. */
export const warnOnce = (
  warn: CacheWarn | undefined,
): CacheWarn | undefined => {
  if (warn === undefined) return undefined;
  const sent = new Set<string>();
  return (message) => {
    if (sent.has(message)) return;
    sent.add(message);
    warn(message);
  };
};

/** Create the store directory (private mode) and drop the catch-all
 * .gitignore into it — every flush starts here. */
export const ensureCacheDir = async (
  dir: string,
  warn?: CacheWarn,
): Promise<void> => {
  await mkdir(dir, { recursive: true, mode: CACHE_DIR_MODE });
  // mkdir leaves an existing directory (and the umask) alone.
  await chmod(dir, CACHE_DIR_MODE).catch((error: unknown) => {
    // A user-chosen cacheDir inside a foreign or shared directory cannot be
    // chmod-ed by us; entries stay 0600 and the cache must still be written.
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EACCES") throw error;
    warn?.(
      `cache directory ${dir} is not owned by this user (${code}): mode 0700 was not applied, entries stay 0600`,
    );
  });
  await ensureGitignore(dir);
};
