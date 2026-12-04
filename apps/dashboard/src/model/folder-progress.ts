/** Per-folder scan progress: verdict files over planned files.
 * Without a usable plan (absent, truncated, 404) there is no percent —
 * callers fall back to the plain "N checked" label. */

const PERCENT_BASE = 100;

/** Folder prefixes of a repo-relative path (`a/b/c.ts` → `a`, `a/b`). */
const prefixes = (path: string): readonly string[] => {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
};

/** Planned file counts keyed by folder path ("" counts the whole scan). */
export const countPlannedByFolder = (
  paths: readonly string[],
): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>();
  counts.set("", paths.length);
  for (const path of paths) {
    for (const folder of prefixes(path)) {
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
  }
  return counts;
};

/** Whole percent of planned files with a verdict, or null without a plan. */
export const folderPercent = (
  checked: number,
  planned: number | null | undefined,
): number | null =>
  planned === null || planned === undefined || planned <= 0
    ? null
    : Math.round((checked / planned) * PERCENT_BASE);
