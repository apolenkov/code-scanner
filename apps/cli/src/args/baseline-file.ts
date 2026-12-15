// Baseline file (spec cli-contract-baseline, scan baseline): the on-disk
// side of `scan --baseline` / `--write-baseline`. The file holds only sorted
// HMAC-SHA256 keys (a multiset: a key repeats once per accepted finding).
// Reading is bounded and refuses anything but a regular file; version 1
// (unkeyed sha256) files are refused with a migration hint. Writing is atomic
// and never follows a link at the destination. Error text names the path and
// a reason, never file content.

import { randomUUID } from "node:crypto";
import { open, rename, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { readBoundedText } from "@codescan/core";

import { defineErrorType } from "./error-type.js";

const MAX_BASELINE_BYTES = 4_194_304;
const FILE_MODE = 0o600;
const KEY_PATTERN = /^[0-9a-f]{64}$/;
const FORMAT_VERSION = 2;
const UNKEYED_VERSION = 1;

export interface BaselineFileError extends Error {
  readonly name: "BaselineFileError";
  readonly cause?: unknown;
}

export const BaselineFileError = defineErrorType<
  [message: string, options?: ErrorOptions],
  BaselineFileError
>("BaselineFileError", ([message, options], make) => make(message, options));

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? "error";

const NOT_REGULAR = "must be a regular file (no symlink) up to 4 MiB";

const invalidMessage = (path: string): string =>
  `baseline file ${path} is not a valid baseline (expected {"version":2,"keys":[…HMAC-SHA256 hex…]})`;

const parseJson = (text: string, invalid: BaselineFileError): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw invalid;
  }
};

const assertKeysShape = (keys: unknown, invalid: BaselineFileError): readonly string[] => {
  if (
    !Array.isArray(keys) ||
    !keys.every((key) => typeof key === "string" && KEY_PATTERN.test(key))
  ) {
    throw invalid;
  }
  return keys as readonly string[];
};

const countKeys = (keys: readonly string[]): ReadonlyMap<string, number> =>
  new Map(
    Array.from(
      Map.groupBy(keys, (key) => key),
      ([key, group]) => [key, group.length] as const,
    ),
  );

/** Strict shape check; the SyntaxError text of JSON.parse can quote file
 * content, so parse failures are reported without it. */
const parseKeys = (text: string, path: string): ReadonlyMap<string, number> => {
  const invalid = new BaselineFileError(invalidMessage(path));
  const parsed = parseJson(text, invalid);
  if (typeof parsed !== "object" || parsed === null) throw invalid;
  const { version, keys, ...rest } = parsed as Record<string, unknown>;
  if (version === UNKEYED_VERSION) {
    throw new BaselineFileError(
      `baseline file ${path} is version 1 (unkeyed sha256); rebuild it: run once with --write-baseline only (without --baseline); needs CODESCAN_BASELINE_KEY`,
    );
  }
  if (version !== FORMAT_VERSION || Object.keys(rest).length > 0) {
    throw invalid;
  }
  return countKeys(assertKeysShape(keys, invalid));
};

/** Regular non-symlink file up to 4 MiB (shared bounded read of core). */
export const readBaselineFile = async (path: string): Promise<ReadonlyMap<string, number>> => {
  const abs = resolve(path);
  const text = await readBoundedText(
    abs,
    MAX_BASELINE_BYTES,
    `baseline file ${abs} ${NOT_REGULAR}`,
  ).catch((error: unknown) => {
    throw error instanceof Error && error.name === "NotBoundedFileError"
      ? new BaselineFileError(error.message, { cause: error })
      : new BaselineFileError(`cannot read baseline file ${abs}: ${codeOf(error)}`, {
          cause: error,
        });
  });
  return parseKeys(text, abs);
};

/** Best effort: makes the rename durable; a platform that cannot open a
 * directory still has the file itself synced. */
const syncDirectory = async (dir: string): Promise<void> => {
  try {
    const handle = await open(dir, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // The baseline is already in place; durability of the entry is optional.
  }
};

const writeTemporary = async (tmp: string, abs: string, body: string): Promise<void> => {
  const handle = await open(tmp, "wx", FILE_MODE).catch((error: unknown) => {
    throw new BaselineFileError(`cannot write baseline file ${abs}: ${codeOf(error)}`, {
      cause: error,
    });
  });
  try {
    try {
      // The mode argument of open applies only at creation, minus umask.
      await handle.chmod(FILE_MODE);
      await handle.writeFile(body, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, abs);
    await syncDirectory(dirname(abs));
  } catch (error) {
    await unlink(tmp).catch(() => undefined);
    throw new BaselineFileError(`cannot write baseline file ${abs}: ${codeOf(error)}`, {
      cause: error,
    });
  }
};

/** Same-directory temp file (exclusive, 0600) + rename: a crash leaves the
 * old file intact, and rename replaces a link at the destination instead of
 * writing through it. */
export const writeBaselineFile = async (path: string, keys: Iterable<string>): Promise<void> => {
  const abs = resolve(path);
  const tmp = `${abs}.${String(process.pid)}.${randomUUID()}.tmp`;
  const body = `${JSON.stringify({
    version: FORMAT_VERSION,
    // Hex digests: code-unit order is the same everywhere.
    keys: [...keys].sort((a, b) => Number(a > b) - Number(a < b)),
  })}\n`;
  await writeTemporary(tmp, abs, body);
};
