import { buildTree } from "./file-tree-build.js";

/** Directory tree over file paths with rolled-up severity/error counts.
 * One pass accumulates every aggregate; single-folder chains collapse into
 * one `a/b/c` node; siblings sort problems-first, then by name. */

/** Findings per severity on one file. */
export interface SeverityCounts {
  readonly high: number;
  readonly medium: number;
  readonly low: number;
}

/** Worst state of a node, driving the row glyph and sibling order. */
export type TreeWorst = "error" | "high" | "medium" | "low" | "clean" | "skipped";

/** One file for the tree: severity from catalog findings, coverage from
 * the file row. Per-tool states ride along for the row chips. */
export interface FileTreeEntry {
  readonly path: string;
  readonly findings: number;
  readonly hasError: boolean;
  readonly severity: SeverityCounts;
  readonly skipped: boolean;
  readonly errorStream?: string;
  readonly streams: Readonly<Record<string, string>>;
  readonly errorCode?: string;
  readonly tools?: Readonly<Record<string, string>>;
}

/** A directory or a file; `children` is empty for files. `checked`
 * counts files with a scan verdict under the node (everything except
 * skipped) — the future per-folder progress numerator. File nodes carry
 * the row's per-tool states and error code for the tool chips. */
export interface FileTreeNode {
  readonly name: string;
  readonly path: string;
  readonly findings: number;
  readonly errors: number;
  readonly isFile: boolean;
  readonly children: readonly FileTreeNode[];
  readonly bySeverity: SeverityCounts;
  readonly skipped: number;
  readonly clean: number;
  readonly files: number;
  readonly worst: TreeWorst;
  readonly checked: number;
  readonly streams: Readonly<Record<string, string>>;
  readonly errorCode?: string;
  readonly tools?: Readonly<Record<string, string>>;
}

/** Structural file-row input: assignable from ApiFileRow. */
interface TreeFileRow {
  readonly path: string;
  readonly verdict: string;
  readonly skipReason?: string;
  readonly streams?: Readonly<Record<string, string>>;
  readonly errorCode?: string;
  readonly tools?: Readonly<Record<string, string>>;
}

/** Structural finding input: assignable from ViewerFinding. */
interface TreeFinding {
  readonly paths: readonly string[];
  readonly severity: string;
}

const NO_SEVERITY: SeverityCounts = { high: 0, medium: 0, low: 0 };

const isSeverityKey = (value: string): value is keyof SeverityCounts =>
  value === "high" || value === "medium" || value === "low";

/** Tree entries from catalog rows: severity comes from the findings
 * catalog by path (an `error` file carries no finding ids), coverage
 * from the row verdict. */
interface SeverityEntry {
  readonly severity: string;
}

const severityOf = (entries: readonly SeverityEntry[]): SeverityCounts =>
  entries.reduce<SeverityCounts>(
    (counts, entry) =>
      isSeverityKey(entry.severity)
        ? { ...counts, [entry.severity]: counts[entry.severity] + 1 }
        : counts,
    { ...NO_SEVERITY },
  );

const entryFor = (file: TreeFileRow, entries: readonly SeverityEntry[]): FileTreeEntry => {
  const streams = file.streams ?? {};
  const errorEntry = Object.entries(streams).find(([, state]) => state === "error");
  return {
    path: file.path,
    findings: entries.length,
    hasError: file.verdict === "error",
    severity: severityOf(entries),
    skipped: file.verdict === "skipped",
    ...(errorEntry === undefined ? {} : { errorStream: errorEntry[0] }),
    streams,
    ...(file.errorCode === undefined ? {} : { errorCode: file.errorCode }),
    ...(file.tools === undefined ? {} : { tools: file.tools }),
  };
};

export const toTreeEntries = (
  files: readonly TreeFileRow[],
  findings: readonly TreeFinding[],
): FileTreeEntry[] => {
  const pairs = findings.flatMap((finding) =>
    finding.paths.map((path) => ({ path, severity: finding.severity })),
  );
  const byPath = Map.groupBy(pairs, (entry) => entry.path);
  return files.map((file) => entryFor(file, byPath.get(file.path) ?? []));
};

/** Build a directory tree; counts on every node include nested files. */
export const buildFileTree = (files: readonly FileTreeEntry[]): FileTreeNode => buildTree(files);
