// Tracked-file manifest validation: the saved path+mode set is the
// scan-time file universe — malformed entries make a resume unsafe.

import { join } from "node:path";

import type { DiscoveredEntry } from "@codescan/core";

import { UiApiError } from "../add-stream/api.js";

const PATH_ESCAPE = "..";
const REGULAR_FILE_MODE = 0o10_0644;
const EXECUTABLE_FILE_MODE = 0o10_0755;
const SYMBOLIC_LINK_MODE = 0o12_0000;
const SUBMODULE_MODE = 0o16_0000;
const GIT_TRACKED_MODES = new Set([
  REGULAR_FILE_MODE,
  EXECUTABLE_FILE_MODE,
  SYMBOLIC_LINK_MODE,
  SUBMODULE_MODE,
]);

export interface TrackedManifestEntry {
  readonly path: string;
  readonly mode: number;
}

export interface TrackedManifestHash {
  readonly path: string;
  readonly sha256: string;
}

const invalidEntry = (entry: TrackedManifestEntry, duplicate: boolean): boolean => {
  const segments = new Set(entry.path.split("/"));
  return (
    entry.path.length === 0 ||
    entry.path.startsWith("/") ||
    entry.path.includes("\0") ||
    segments.has(PATH_ESCAPE) ||
    segments.has(".") ||
    duplicate ||
    !GIT_TRACKED_MODES.has(entry.mode)
  );
};

const duplicatePaths = (entries: readonly TrackedManifestEntry[]): ReadonlySet<string> =>
  new Set(
    [...Map.groupBy(entries, (entry) => entry.path)]
      .filter(([, grouped]) => grouped.length > 1)
      .map(([path]) => path),
  );

export const manifestEntriesForTarget = (
  targetDir: string,
  entries: readonly TrackedManifestEntry[],
): readonly DiscoveredEntry[] => {
  const duplicates = duplicatePaths(entries);
  return entries.map((entry) => {
    if (invalidEntry(entry, duplicates.has(entry.path))) {
      throw new UiApiError("resume-mismatch", "saved tracked-file manifest is invalid", {
        reason: "manifest-invalid",
      });
    }
    const segments = entry.path.split("/");
    return {
      path: entry.path,
      mode: entry.mode,
      absPath: join(targetDir, ...segments),
    };
  });
};
