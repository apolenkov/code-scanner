import type { FindingSortBy } from "./finding-sort.js";
import { compareFindings, compareText, sortFindings } from "./finding-sort.js";
import type { ReportData, ViewerFile, ViewerFinding } from "./report-data.js";

export type { FindingSortBy } from "./finding-sort.js";
export { sortFindings } from "./finding-sort.js";
export type {
  CatalogCoverage,
  CoverageByStream,
  PiCoverageSummary,
  PiFileStatus,
  PiGateSummary,
  PiProvenanceSummary,
  PiReviewDisplay,
  ReportData,
  ViewerFile,
  ViewerFinding,
} from "./report-data.js";

/** Pure viewer model: filters / group-by / access to window.__SCAN_REPORT__.
 * Kept out of components so it is testable without a DOM. */

declare global {
  interface Window {
    __SCAN_REPORT__?: ReportData;
  }
}

export const EMPTY_REPORT: ReportData = Object.freeze({
  schemaVersion: 0,
  findings: [],
  files: [],
});

export const loadReport = (): ReportData =>
  typeof window === "undefined" || window.__SCAN_REPORT__ === undefined
    ? EMPTY_REPORT
    : window.__SCAN_REPORT__;

/** Top-level directory of a path ("src/a.ts" → "src"; "a.ts" → "."). */
export const directoryOf = (path: string): string => {
  const slash = path.indexOf("/");
  return slash === -1 ? "." : path.slice(0, slash);
};

export interface FileFilter {
  /** true → flagged only; false → clean only; null → all. */
  readonly flagged: boolean | null;
  readonly directory: string | null;
  readonly verdict: string | null;
}

export const ALL_FILES: FileFilter = {
  flagged: null,
  directory: null,
  verdict: null,
};

const fileFlagged = (file: ViewerFile): boolean => file.verdict === "flagged";

export const filterFiles = (
  files: readonly ViewerFile[],
  filter: FileFilter,
): readonly ViewerFile[] =>
  files.filter(
    (file) =>
      (filter.flagged === null || fileFlagged(file) === filter.flagged) &&
      (filter.directory === null ||
        directoryOf(file.path) === filter.directory) &&
      (filter.verdict === null || file.verdict === filter.verdict),
  );

export interface FindingFilter {
  readonly kind: string | null;
  readonly detector: string | null;
  readonly severity: string | null;
  readonly directory: string | null;
  /** Verdict of a file the finding is attributed to (needs `files`). */
  readonly verdict: string | null;
  /** Case-insensitive substring over finding path, kind and masked excerpt. */
  readonly q: string | null;
}

export const ALL_FINDINGS: FindingFilter = {
  kind: null,
  detector: null,
  severity: null,
  directory: null,
  verdict: null,
  q: null,
};

/** Normalized query: empty/blank queries are inactive, matching is
 * case-insensitive. */
const queryOf = (q: string | null): string => q?.trim().toLowerCase() ?? "";

/** Finding-level predicates shared by filterFindings and groupFiles:
 * kind/detector/severity equality plus the q substring over path, kind and
 * excerpt. File-level fields (verdict, directory) are applied separately. */
const findingFieldMatch = (
  finding: ViewerFinding,
  filter: FindingFilter,
  query: string,
): boolean =>
  (filter.kind === null || finding.kind === filter.kind) &&
  (filter.detector === null || finding.detectors.includes(filter.detector)) &&
  (filter.severity === null || finding.severity === filter.severity) &&
  (query === "" ||
    finding.paths.some((path) => path.toLowerCase().includes(query)) ||
    finding.kind.toLowerCase().includes(query) ||
    finding.excerpt.toLowerCase().includes(query));

interface VerdictIndex {
  readonly byPath: ReadonlyMap<string, string>;
  readonly byId: ReadonlyMap<string, ReadonlySet<string>>;
}

/** Precomputed verdict lookup for the finding-level `verdict` filter: a
 * finding carries a verdict when any file it is attributed to — by path or
 * by findingIds — has it. */
const verdictIndex = (files: readonly ViewerFile[]): VerdictIndex => {
  const byPath = new Map<string, string>();
  const byId = new Map<string, Set<string>>();
  for (const file of files) {
    byPath.set(file.path, file.verdict);
    for (const id of file.findingIds) {
      byId.set(id, (byId.get(id) ?? new Set<string>()).add(file.verdict));
    }
  }
  return { byPath, byId };
};

const verdictMatch = (
  finding: ViewerFinding,
  verdict: string,
  index: VerdictIndex,
): boolean =>
  finding.paths.some((path) => index.byPath.get(path) === verdict) ||
  (index.byId.get(finding.id)?.has(verdict) ?? false);

export const filterFindings = (
  findings: readonly ViewerFinding[],
  filter: FindingFilter,
  files: readonly ViewerFile[] = [],
  sortBy: FindingSortBy = "severity",
): readonly ViewerFinding[] => {
  const query = queryOf(filter.q);
  const verdict = filter.verdict;
  const index = verdict === null ? null : verdictIndex(files);
  return sortFindings(
    findings.filter(
      (finding) =>
        findingFieldMatch(finding, filter, query) &&
        (filter.directory === null ||
          finding.paths.some(
            (path) => directoryOf(path) === filter.directory,
          )) &&
        (verdict === null ||
          (index !== null && verdictMatch(finding, verdict, index))),
    ),
    sortBy,
  );
};

export type GroupBy =
  "none" | "file" | "kind" | "detector" | "severity" | "directory";

/** Finding-keyed groupings accepted by groupFindings; "file" is files-first
 * and lives in groupFiles so zero-finding files keep their rows. */
export type FindingGroupBy = Exclude<GroupBy, "file">;

export interface FindingGroup {
  readonly key: string;
  readonly items: readonly ViewerFinding[];
  /** Set for file groups: the FileVerdict row behind the group. */
  readonly file?: ViewerFile;
}

const findingGroupKey = (
  finding: ViewerFinding,
  by: FindingGroupBy,
): string => {
  switch (by) {
    case "kind":
      return finding.kind;
    case "severity":
      return finding.severity;
    case "detector":
      return finding.detectors.join("+");
    case "directory":
      return directoryOf(finding.paths[0] ?? ".");
    case "none":
      return "";
  }
};

export const groupFindings = (
  findings: readonly ViewerFinding[],
  by: FindingGroupBy,
  sortBy: FindingSortBy = "severity",
): readonly FindingGroup[] => {
  const ordered = sortFindings(findings, sortBy);
  if (by === "none") {
    return [{ key: "", items: ordered }];
  }
  const groups = new Map<string, ViewerFinding[]>();
  for (const finding of ordered) {
    const key = findingGroupKey(finding, by);
    groups.set(key, [...(groups.get(key) ?? []), finding]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, items]) => ({ key, items }));
};

/** File-grouped catalog: one group per FileVerdict row — flagged, clean,
 * skipped and error alike — so scan coverage stays visible. Group key is the
 * file path; `file` carries the verdict row for the header.
 *
 * File-level filters (verdict, directory) admit or drop whole rows.
 * kind/detector/severity and the q substring filter the findings inside each
 * group; a group emptied this way survives only while the file path itself
 * matches a non-empty query — otherwise a kind filter would drown the view
 * in empty rows (plan ledger F11). */
export const groupFiles = (
  files: readonly ViewerFile[],
  findings: readonly ViewerFinding[],
  filter: FindingFilter,
  sortBy: FindingSortBy = "severity",
): readonly FindingGroup[] => {
  const query = queryOf(filter.q);
  const findingFiltered =
    filter.kind !== null ||
    filter.detector !== null ||
    filter.severity !== null ||
    query !== "";
  return [...files]
    .sort((a, b) => compareText(a.path, b.path))
    .flatMap((file) => {
      if (filter.verdict !== null && file.verdict !== filter.verdict) {
        return [];
      }
      if (
        filter.directory !== null &&
        directoryOf(file.path) !== filter.directory
      ) {
        return [];
      }
      const items = sortFindings(
        findingsForFile(findings, file).filter((finding) =>
          findingFieldMatch(finding, filter, query),
        ),
        sortBy,
      );
      const pathHit = query !== "" && file.path.toLowerCase().includes(query);
      if (items.length === 0 && findingFiltered && !pathHit) {
        return [];
      }
      return [{ key: file.path, file, items }];
    });
};

/** Unique values of a field for building filter selects. */
export const distinct = (values: readonly string[]): readonly string[] =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b));

export const fileDirectories = (
  files: readonly ViewerFile[],
): readonly string[] => distinct(files.map((f) => directoryOf(f.path)));

/** Findings attributed to a file: union of the file's findingIds and the
 * finding's duplicate-group paths — a multi-path finding lands on every
 * file it names. */
export const findingsForFile = (
  findings: readonly ViewerFinding[],
  file: ViewerFile,
): readonly ViewerFinding[] => {
  const ids = new Set(file.findingIds);
  return findings
    .filter(
      (finding) => ids.has(finding.id) || finding.paths.includes(file.path),
    )
    .sort(compareFindings);
};

/** Distinct findings shown: by-file groups repeat a multi-path finding under
 * every file it names, so summing group sizes would overcount. */
export const countShownFindings = (groups: readonly FindingGroup[]): number =>
  new Set(groups.flatMap((group) => group.items.map((item) => item.id))).size;
