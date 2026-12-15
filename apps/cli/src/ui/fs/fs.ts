import type { Dirent } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

import { UiApiError } from "../add-stream/api.js";
import type { ApiFsEntry, ApiFsListing } from "../cache-warning/dto.js";
import {
  assertInsideHome,
  fsCode,
  fsDirectoryOperation,
  isSecretName,
  isSecretPath,
  outsideHome,
  resolveFsDirectory,
} from "./fs-path.js";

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

const transientEntryError = (error: unknown): boolean => {
  const code = fsCode(error);
  return code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP";
};

const hiddenOutside = (error: unknown): boolean =>
  error instanceof UiApiError && error.code === "outside-home";

const resolveEntryPath = async (
  home: string,
  parent: string,
  entry: Dirent,
): Promise<string | undefined> => {
  try {
    const path = await realpath(join(parent, entry.name));
    assertInsideHome(home, path);
    return path;
  } catch (error) {
    // An entry that already points outside is hidden, not an error:
    // only the requested path itself answers 403. A replacement that
    // lands after this check still fails the whole listing below.
    if (hiddenOutside(error)) return undefined;
    // Entries may disappear during enumeration; a dangling link is not a
    // directory, and a symlink loop cannot be canonicalized either.
    if (transientEntryError(error)) return undefined;
    throw error;
  }
};

const directoryEntry = async (
  home: string,
  path: string,
  name: string,
): Promise<ApiFsEntry | undefined> => {
  if (isSecretPath(home, path) || !(await stat(path)).isDirectory()) return undefined;
  const isGit = await isGitDirectory(path);
  // Reject a persistent replacement of this entry or any ancestor after
  // its boundary check, including redirects into forbidden directories.
  if ((await realpath(path)) !== path) outsideHome();
  return { name, path, isGit };
};

const resolveEntry = async (
  home: string,
  parent: string,
  entry: Dirent,
): Promise<ApiFsEntry | undefined> => {
  try {
    const path = await resolveEntryPath(home, parent, entry);
    return path === undefined ? undefined : await directoryEntry(home, path, entry.name);
  } catch (error) {
    if (transientEntryError(error)) return undefined;
    throw error;
  }
};

const visibleDirectory = (entry: Dirent, hidden: boolean): boolean =>
  !isSecretName(entry.name) &&
  (hidden || !entry.name.startsWith(".")) &&
  (entry.isDirectory() || entry.isSymbolicLink());

interface CollectEntriesInput {
  readonly home: string;
  readonly path: string;
  readonly candidates: readonly Dirent[];
  readonly index: number;
  readonly entries: readonly ApiFsEntry[];
}

const collectEntries = async ({
  home,
  path,
  candidates,
  index,
  entries,
}: CollectEntriesInput): Promise<{
  readonly entries: readonly ApiFsEntry[];
  readonly truncated: boolean;
}> => {
  const candidate = candidates[index];
  if (candidate === undefined) {
    return { entries, truncated: false };
  }
  // Stop before resolving more entries: canonicalization and metadata
  // reads must not scale with the directory size past the response limit.
  if (entries.length === ENTRY_LIMIT) {
    return { entries, truncated: true };
  }
  const entry = await resolveEntry(home, path, candidate);
  const nextEntries = entry === undefined ? entries : [...entries, entry];
  return collectEntries({ home, path, candidates, index: index + 1, entries: nextEntries });
};

const readEntries = async (
  home: string,
  path: string,
  hidden: boolean,
): Promise<Pick<ApiFsListing, "entries" | "truncated">> => {
  const candidates = (await readdir(path, { withFileTypes: true }))
    .filter((entry) => visibleDirectory(entry, hidden))
    .sort((left, right) => left.name.localeCompare(right.name));
  const collected = await collectEntries({
    home,
    path,
    candidates,
    index: 0,
    entries: [],
  });
  // Reject a parent replaced by a symlink during enumeration.
  if ((await realpath(path)) !== path) outsideHome();
  return {
    entries: collected.entries,
    ...(collected.truncated ? { truncated: true } : {}),
  };
};

export const listUiDirectories = async (url: URL, homeDir: () => string): Promise<ApiFsListing> => {
  const hidden = showHidden(url);
  const root = homeDir();
  const { home, path } = await resolveFsDirectory(root, url.searchParams.get("path") ?? root);
  const listing = await fsDirectoryOperation(() => readEntries(home, path, hidden));
  return { path, parent: path === home ? null : dirname(path), ...listing };
};
