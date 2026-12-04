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
export type TreeWorst =
  "error" | "high" | "medium" | "low" | "clean" | "skipped";

/** One file for the tree: severity from catalog findings, coverage from
 * the file row. Per-tool states ride along for the row chips. */
interface FileTreeEntry {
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
export const toTreeEntries = (
  files: readonly TreeFileRow[],
  findings: readonly TreeFinding[],
): FileTreeEntry[] => {
  const counts = new Map<string, number>();
  const severities = new Map<string, SeverityCounts>();
  for (const finding of findings) {
    for (const path of finding.paths) {
      counts.set(path, (counts.get(path) ?? 0) + 1);
      if (isSeverityKey(finding.severity)) {
        const current = severities.get(path) ?? { ...NO_SEVERITY };
        severities.set(path, {
          ...current,
          [finding.severity]: current[finding.severity] + 1,
        });
      }
    }
  }
  return files.map((file) => {
    const streams = file.streams ?? {};
    const errorEntry = Object.entries(streams).find(
      ([, state]) => state === "error",
    );
    return {
      path: file.path,
      findings: counts.get(file.path) ?? 0,
      hasError: file.verdict === "error",
      severity: severities.get(file.path) ?? { ...NO_SEVERITY },
      skipped: file.verdict === "skipped",
      ...(errorEntry === undefined ? {} : { errorStream: errorEntry[0] }),
      streams,
      ...(file.errorCode === undefined ? {} : { errorCode: file.errorCode }),
      ...(file.tools === undefined ? {} : { tools: file.tools }),
    };
  });
};

interface MutableNode {
  name: string;
  path: string;
  findings: number;
  errors: number;
  isFile: boolean;
  children: Map<string, MutableNode>;
  bySeverity: { high: number; medium: number; low: number };
  skipped: number;
  clean: number;
  files: number;
  worstRank: number;
  checked: number;
  streams: Record<string, string>;
  errorCode: string | undefined;
  tools: Record<string, string> | undefined;
}

const WORST_RANK: Readonly<Record<TreeWorst, number>> = {
  error: 0,
  high: 1,
  medium: 2,
  low: 3,
  clean: 4,
  skipped: 5,
};

const RANK_OF: Readonly<Record<TreeWorst, number>> = WORST_RANK;

const worstOfEntry = (entry: FileTreeEntry): TreeWorst => {
  if (entry.hasError) {
    return "error";
  }
  if (entry.severity.high > 0) {
    return "high";
  }
  if (entry.severity.medium > 0) {
    return "medium";
  }
  if (entry.severity.low > 0 || entry.findings > 0) {
    return "low";
  }
  if (entry.skipped) {
    return "skipped";
  }
  return "clean";
};

const emptyNode = (name: string, path: string): MutableNode => ({
  name,
  path,
  findings: 0,
  errors: 0,
  isFile: false,
  children: new Map(),
  bySeverity: { high: 0, medium: 0, low: 0 },
  skipped: 0,
  clean: 0,
  files: 0,
  // Worse than any real worst so the first entry always wins.
  worstRank: 6,
  checked: 0,
  streams: {},
  errorCode: undefined,
  tools: undefined,
});

const addEntry = (node: MutableNode, entry: FileTreeEntry): void => {
  node.findings += entry.findings;
  node.errors += entry.hasError ? 1 : 0;
  node.bySeverity.high += entry.severity.high;
  node.bySeverity.medium += entry.severity.medium;
  node.bySeverity.low += entry.severity.low;
  node.skipped += entry.skipped ? 1 : 0;
  const clean = !entry.hasError && !entry.skipped && entry.findings === 0;
  node.clean += clean ? 1 : 0;
  node.files += 1;
  node.checked += entry.skipped ? 0 : 1;
  node.worstRank = Math.min(node.worstRank, RANK_OF[worstOfEntry(entry)]);
};

const RANK_TO_WORST = (
  Object.entries(WORST_RANK) as readonly (readonly [TreeWorst, number])[]
).reduce<Record<number, TreeWorst>>((index, [worst, rank]) => {
  index[rank] = worst;
  return index;
}, {});

const sortedChildren = (
  children: Map<string, MutableNode>,
): readonly FileTreeNode[] =>
  [...children.values()]
    .sort(
      (left, right) =>
        left.worstRank - right.worstRank || left.name.localeCompare(right.name),
    )
    .map(freeze);

/** Merge a lone directory chain (`a` → `b` → `c`) into one `a/b/c`
 * node so deep single-child paths cost one row. */
const freeze = (node: MutableNode): FileTreeNode => {
  const frozen: FileTreeNode = {
    name: node.name,
    path: node.path,
    findings: node.findings,
    errors: node.errors,
    isFile: node.isFile,
    children: sortedChildren(node.children),
    bySeverity: { ...node.bySeverity },
    skipped: node.skipped,
    clean: node.clean,
    files: node.files,
    worst: RANK_TO_WORST[node.worstRank] ?? "clean",
    checked: node.checked,
    streams: { ...node.streams },
    ...(node.errorCode === undefined ? {} : { errorCode: node.errorCode }),
    ...(node.tools === undefined ? {} : { tools: { ...node.tools } }),
  };
  if (!frozen.isFile && frozen.children.length === 1) {
    const only = frozen.children[0];
    if (only !== undefined && !only.isFile) {
      return { ...only, name: `${frozen.name}/${only.name}` };
    }
  }
  return frozen;
};

/** Build a directory tree; counts on every node include nested files. */
export const buildFileTree = (
  files: readonly FileTreeEntry[],
): FileTreeNode => {
  const root = emptyNode("", "");
  for (const file of files) {
    const parts = file.path.split("/").filter((part) => part.length > 0);
    if (parts.length === 0) {
      continue;
    }
    addEntry(root, file);
    const leaf = parts.reduce<MutableNode>((current, part) => {
      const path = current.path === "" ? part : `${current.path}/${part}`;
      const cached = current.children.get(part);
      const next = cached ?? emptyNode(part, path);
      if (cached === undefined) {
        current.children.set(part, next);
      }
      addEntry(next, file);
      return next;
    }, root);
    leaf.isFile = true;
    leaf.streams = { ...file.streams };
    leaf.errorCode = file.errorCode;
    leaf.tools = file.tools === undefined ? undefined : { ...file.tools };
  }
  return freezeRoot(root);
};

const freezeRoot = (root: MutableNode): FileTreeNode => ({
  name: "",
  path: "",
  findings: root.findings,
  errors: root.errors,
  isFile: false,
  children: sortedChildren(root.children),
  bySeverity: { ...root.bySeverity },
  skipped: root.skipped,
  clean: root.clean,
  files: root.files,
  worst:
    root.files === 0 ? "clean" : (RANK_TO_WORST[root.worstRank] ?? "clean"),
  checked: root.checked,
  streams: {},
});
