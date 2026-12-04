import type { Dirent } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

import { UiApiError } from "./ui-api.js";
import type { ApiFsEntry, ApiFsListing } from "./ui-dto.js";
import {
  assertInsideHome,
  fsCode,
  fsDirectoryOperation,
  isSecretName,
  isSecretPath,
  outsideHome,
  resolveFsDirectory,
} from "./ui-fs-path.js";

const ENTRY_LIMIT = 2000;

const showHidden = (url: URL): boolean => {
  const hidden = url.searchParams.get("hidden");
  if (hidden !== null && hidden !== "0" && hidden !== "1") {
    throw new UiApiError("invalid-request", "hidden must be 0 or 1");
  }
  return hidden === "1";
};

const isGitDirectory = async (path: string): Promise<boolean> => {
  try {
    // A marker symlink is not followed: detection reads no repository data.
    const marker = await lstat(join(path, ".git"));
    return marker.isFile() || marker.isDirectory();
  } catch {
    return false;
  }
};

const resolveEntry = async (
  home: string,
  parent: string,
  entry: Dirent,
): Promise<ApiFsEntry | undefined> => {
  try {
    const path = await realpath(join(parent, entry.name));
    try {
      assertInsideHome(home, path);
    } catch (error) {
      // An entry that already points outside is hidden, not an error:
      // only the requested path itself answers 403. A replacement that
      // lands after this check still fails the whole listing below.
      if (error instanceof UiApiError && error.code === "outside-home")
        return undefined;
      throw error;
    }
    if (isSecretPath(home, path) || !(await stat(path)).isDirectory())
      return undefined;
    const isGit = await isGitDirectory(path);
    // Reject a persistent replacement of this entry or any ancestor after
    // its boundary check, including redirects into forbidden directories.
    if ((await realpath(path)) !== path) outsideHome();
    return { name: entry.name, path, isGit };
  } catch (error) {
    // Entries may disappear during enumeration; a dangling link is not a
    // directory, and a symlink loop cannot be canonicalized either.
    const code = fsCode(error);
    if (code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP")
      return undefined;
    throw error;
  }
};

const visibleDirectory = (entry: Dirent, hidden: boolean): boolean =>
  !isSecretName(entry.name) &&
  (hidden || !entry.name.startsWith(".")) &&
  (entry.isDirectory() || entry.isSymbolicLink());

const readEntries = async (
  home: string,
  path: string,
  hidden: boolean,
): Promise<Pick<ApiFsListing, "entries" | "truncated">> => {
  const candidates = (await readdir(path, { withFileTypes: true }))
    .filter((entry) => visibleDirectory(entry, hidden))
    .sort((left, right) => left.name.localeCompare(right.name));
  const entries: ApiFsEntry[] = [];
  const state = { truncated: false };
  for (const candidate of candidates) {
    // Stop before resolving more entries: canonicalization and metadata
    // reads must not scale with the directory size past the response limit.
    if (entries.length === ENTRY_LIMIT) {
      state.truncated = true;
      break;
    }
    const entry = await resolveEntry(home, path, candidate);
    if (entry === undefined) continue;
    entries.push(entry);
  }
  // Reject a parent replaced by a symlink during enumeration.
  if ((await realpath(path)) !== path) outsideHome();
  return { entries, ...(state.truncated ? { truncated: true } : {}) };
};

export const listUiDirectories = async (
  url: URL,
  homeDir: () => string,
): Promise<ApiFsListing> => {
  const hidden = showHidden(url);
  const root = homeDir();
  const { home, path } = await resolveFsDirectory(
    root,
    url.searchParams.get("path") ?? root,
  );
  const listing = await fsDirectoryOperation(() =>
    readEntries(home, path, hidden),
  );
  return { path, parent: path === home ? null : dirname(path), ...listing };
};
