// Staged path resolution for gitleaks report paths: exact hits first, then
// case/NFC-folded twins when an ancestor directory has multiple spellings.
import { foldKey } from "../gitleaks-stage-archive/gitleaks-stage-copy.js";

/** Matches a reported path against the staged set; see `matchReportedPath`. */
export type StagedPathResolver = (reported: string) => {
  readonly path: string | undefined;
  readonly ambiguous: boolean;
};

/** Directory prefixes of a repo-relative path, outermost first. */
const ancestors = (path: string): string[] => {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
};

const buildSpellings = (staged: ReadonlySet<string>): ReadonlyMap<string, ReadonlySet<string>> => {
  const pairs = [...staged].flatMap((path) =>
    ancestors(path).map((dir) => ({ key: foldKey(dir), dir })),
  );
  const grouped = Map.groupBy(pairs, (pair) => pair.key);
  return new Map(
    [...grouped.entries()].map(
      ([key, entries]) =>
        [key, new Set(entries.map(({ dir }) => dir))] as const satisfies readonly [
          string,
          ReadonlySet<string>,
        ],
    ),
  );
};

const buildFolded = (
  staged: ReadonlySet<string>,
  spellings: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, readonly string[]> =>
  Map.groupBy(
    [...staged].filter((path) =>
      ancestors(path).some((dir) => (spellings.get(foldKey(dir))?.size ?? 0) > 1),
    ),
    (path) => foldKey(path),
  );

/** Staged path for a reported one: exact, else — only among staged paths
 * with an ancestor directory spelled differently elsewhere in the set — by
 * the case/NFC-folded name. `Dir/sub/a.txt` and `dir/b.txt` share the
 * directory on a case-insensitive volume and gitleaks reports the spelling
 * on disk; any other case mismatch is not a staged file and stays
 * unmatched. Several folded candidates are ambiguous: no path, flagged. */
export const stagedPathResolver = (staged: ReadonlySet<string>): StagedPathResolver => {
  const spellings = buildSpellings(staged);
  const byFolded = buildFolded(staged, spellings);
  return (reported) => {
    if (staged.has(reported)) return { path: reported, ambiguous: false };
    const candidates = byFolded.get(foldKey(reported)) ?? [];
    const [only] = candidates;
    return candidates.length === 1
      ? { path: only, ambiguous: false }
      : { path: undefined, ambiguous: candidates.length > 1 };
  };
};
