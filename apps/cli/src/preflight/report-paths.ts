// Report output path safety (spec catalog-report): canonicalization and
// containment checks for the prospective report dir — shared by the CLI
// scan path and the UI run manager.

import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

export const isInsideDir = (dir: string, absPath: string): boolean => {
  const rel = relative(dir, absPath);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/** True when two canonical directories overlap in either direction: equal,
 * one inside the other, or one an ancestor of the other. A report directory
 * that merely *contains* the scan target is as unusable as one nested in it:
 * every tracked file would sit inside the report dir and be filtered out of
 * the scan. */
export const dirsOverlap = (a: string, b: string): boolean =>
  a === b || isInsideDir(a, b) || isInsideDir(b, a);

const isMissingPathError = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
};

const isUnresolvedSymlink = async (path: string): Promise<boolean> => {
  try {
    return (await lstat(path)).isSymbolicLink();
  } catch (error) {
    if (isMissingPathError(error)) {
      return false;
    }
    throw error;
  }
};

const recoverMissingPath = async (
  path: string,
  tail: readonly string[],
  error: unknown,
): Promise<string> => {
  if (!isMissingPathError(error)) {
    throw error;
  }
  if (await isUnresolvedSymlink(path)) {
    throw new Error("report directory contains an unresolved symlink");
  }
  const parent = dirname(path);
  if (parent === path) {
    throw error;
  }
  return canonicalizePathForCreation(parent, [basename(path), ...tail]);
};

/** Canonicalize a prospective output path without creating its missing tail. */
const canonicalizePathForCreation = async (
  path: string,
  tail: readonly string[] = [],
): Promise<string> => {
  try {
    return resolve(await realpath(path), ...tail);
  } catch (error) {
    return recoverMissingPath(path, tail, error);
  }
};

export const canonicalizeReportPath = (path: string): Promise<string> =>
  canonicalizePathForCreation(resolve(path));
