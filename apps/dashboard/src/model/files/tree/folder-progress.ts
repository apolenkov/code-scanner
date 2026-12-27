/** Per-folder scan progress: checked files over planned files.
 * Without a usable plan (absent, truncated, 404) there is no percent —
 * callers fall back to the plain "N checked" label. */

import { displayPath } from "@codescan/viewer";
const PERCENT_BASE = 100;

/** Folder prefixes of a repo-relative path (`a/b/c.ts` → `a`, `a/b`). */
const prefixes = (path: string): readonly string[] => {
  const parts = displayPath(path).split("/").slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
};

/** Planned file counts keyed by folder path ("" counts the whole scan). */
export const countPlannedByFolder = (paths: readonly string[]): ReadonlyMap<string, number> => {
  const folders = paths.flatMap((path) => prefixes(path));
  const grouped = Array.from(
    Map.groupBy(folders, (folder) => folder),
    ([folder, list]): readonly [string, number] => [folder, list.length],
  );
  return new Map([["", paths.length] as const, ...grouped]);
};

/** Whole percent of planned files fully checked, or null without a plan. */
export const folderPercent = (
  checked: number,
  planned: number | null | undefined,
): number | null => {
  if (planned === null || planned === undefined || planned <= 0) return null;
  if (checked >= planned) return PERCENT_BASE;
  return Math.min(PERCENT_BASE - 1, Math.round((checked / planned) * PERCENT_BASE));
};
