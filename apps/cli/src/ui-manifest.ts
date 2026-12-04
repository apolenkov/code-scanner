// Tracked-file manifest validation: the saved path+mode set is the
// scan-time file universe — malformed entries make a resume unsafe.

import { join } from "node:path";

import type { DiscoveredEntry } from "@codescan/core";

import { UiApiError } from "./ui-api.js";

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

export const manifestEntriesForTarget = (
  targetDir: string,
  entries: readonly TrackedManifestEntry[],
): readonly DiscoveredEntry[] => {
  const paths = new Set<string>();
  return entries.map((entry) => {
    const segments = entry.path.split("/");
    if (
      entry.path.length === 0 ||
      entry.path.startsWith("/") ||
      entry.path.includes("\0") ||
      segments.includes(PATH_ESCAPE) ||
      segments.includes(".") ||
      paths.has(entry.path) ||
      !GIT_TRACKED_MODES.has(entry.mode)
    ) {
      throw new UiApiError(
        "resume-mismatch",
        "saved tracked-file manifest is invalid",
        {
          reason: "manifest-invalid",
        },
      );
    }
    paths.add(entry.path);
    return {
      path: entry.path,
      mode: entry.mode,
      absPath: join(targetDir, ...segments),
    };
  });
};
