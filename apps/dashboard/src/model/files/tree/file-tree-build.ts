import { displayPath } from "@codescan/viewer";

import type { FileTreeEntry, FileTreeNode, SeverityCounts, TreeWorst } from "./file-tree.js";

const WORST_RANK: Readonly<Record<TreeWorst, number>> = {
  error: 0,
  high: 1,
  medium: 2,
  low: 3,
  clean: 4,
  skipped: 5,
};

const RANK_OF: Readonly<Record<TreeWorst, number>> = WORST_RANK;

const RANK_TO_WORST: Readonly<Record<number, TreeWorst>> = {
  0: "error",
  1: "high",
  2: "medium",
  3: "low",
  4: "clean",
  5: "skipped",
};

const NO_RANK = 6;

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

interface Aggregate {
  readonly findings: number;
  readonly errors: number;
  readonly bySeverity: SeverityCounts;
  readonly skipped: number;
  readonly clean: number;
  readonly files: number;
  readonly worstRank: number;
  readonly checked: number;
}

const EMPTY_AGGREGATE: Aggregate = {
  findings: 0,
  errors: 0,
  bySeverity: { high: 0, medium: 0, low: 0 },
  skipped: 0,
  clean: 0,
  files: 0,
  worstRank: NO_RANK,
  checked: 0,
};

const errorCount = (entry: FileTreeEntry): number => (entry.hasError ? 1 : 0);
const skippedCount = (entry: FileTreeEntry): number => (entry.skipped ? 1 : 0);
const cleanCount = (entry: FileTreeEntry): number =>
  !entry.hasError && !entry.skipped && entry.findings === 0 ? 1 : 0;
const checkedCount = (entry: FileTreeEntry): number => (entry.hasError || entry.skipped ? 0 : 1);

const foldEntry = (aggregate: Aggregate, entry: FileTreeEntry): Aggregate => ({
  findings: aggregate.findings + entry.findings,
  errors: aggregate.errors + errorCount(entry),
  bySeverity: {
    high: aggregate.bySeverity.high + entry.severity.high,
    medium: aggregate.bySeverity.medium + entry.severity.medium,
    low: aggregate.bySeverity.low + entry.severity.low,
  },
  skipped: aggregate.skipped + skippedCount(entry),
  clean: aggregate.clean + cleanCount(entry),
  files: aggregate.files + 1,
  worstRank: Math.min(aggregate.worstRank, RANK_OF[worstOfEntry(entry)]),
  checked: aggregate.checked + checkedCount(entry),
});

const addChild = (aggregate: Aggregate, child: FileTreeNode): Aggregate => ({
  findings: aggregate.findings + child.findings,
  errors: aggregate.errors + child.errors,
  bySeverity: {
    high: aggregate.bySeverity.high + child.bySeverity.high,
    medium: aggregate.bySeverity.medium + child.bySeverity.medium,
    low: aggregate.bySeverity.low + child.bySeverity.low,
  },
  skipped: aggregate.skipped + child.skipped,
  clean: aggregate.clean + child.clean,
  files: aggregate.files + child.files,
  worstRank: Math.min(aggregate.worstRank, RANK_OF[child.worst]),
  checked: aggregate.checked + child.checked,
});

interface DraftNode {
  readonly name: string;
  readonly path: string;
  readonly fileEntries: FileTreeEntry[];
  readonly children: Map<string, DraftNode>;
}

const emptyDraft = (name: string, path: string): DraftNode => ({
  name,
  path,
  fileEntries: [],
  children: new Map(),
});

const childDraftOf = (parent: DraftNode, head: string): DraftNode => {
  const existing = parent.children.get(head);
  if (existing !== undefined) {
    return existing;
  }
  const path = parent.path === "" ? head : `${parent.path}/${head}`;
  const child = emptyDraft(head, path);
  parent.children.set(head, child);
  return child;
};

const insertFile = (root: DraftNode, file: FileTreeEntry): void => {
  const label = displayPath(file.path);
  const parts = label.split("/").filter((part) => part.length > 0);
  if (parts.length === 0) {
    return;
  }
  const parent = parts.slice(0, -1).reduce(childDraftOf, root);
  const name = parts.at(-1) ?? "";
  // A literal escape in a valid name may look like an invalid byte.
  const leaf = label === file.path ? childDraftOf(parent, name) : emptyDraft(name, file.path);
  if (label !== file.path) parent.children.set(file.path, leaf);
  leaf.fileEntries.push(file);
};

const buildRootDraft = (files: readonly FileTreeEntry[]): DraftNode => {
  const root = emptyDraft("", "");
  files.forEach((file) => {
    insertFile(root, file);
  });
  return root;
};

interface NodeMeta {
  readonly name: string;
  readonly path: string;
  readonly isFile: boolean;
  readonly children: readonly FileTreeNode[];
}

interface NodeExtras {
  readonly streams: Readonly<Record<string, string>>;
  readonly errorCode?: string;
  readonly tools?: Readonly<Record<string, string>>;
}

const makeNode = (meta: NodeMeta, aggregate: Aggregate, extras: NodeExtras): FileTreeNode => ({
  name: meta.name,
  path: meta.path,
  findings: aggregate.findings,
  errors: aggregate.errors,
  isFile: meta.isFile,
  children: meta.children,
  bySeverity: { ...aggregate.bySeverity },
  skipped: aggregate.skipped,
  clean: aggregate.clean,
  files: aggregate.files,
  worst: RANK_TO_WORST[aggregate.worstRank] ?? "clean",
  checked: aggregate.checked,
  streams: { ...extras.streams },
  ...(extras.errorCode === undefined ? {} : { errorCode: extras.errorCode }),
  ...(extras.tools === undefined ? {} : { tools: { ...extras.tools } }),
});

const frozenChildrenOf = (draft: DraftNode): readonly FileTreeNode[] =>
  Array.from(draft.children.values())
    .map((child) => ({ name: child.name, node: freezeDraft(child) }))
    .toSorted(
      (left, right) =>
        RANK_OF[left.node.worst] - RANK_OF[right.node.worst] || left.name.localeCompare(right.name),
    )
    .map((entry) => entry.node);

/** Merge a lone directory chain (`a` → `b` → `c`) into one `a/b/c`
 * node so deep single-child paths cost one row. */
const collapse = (node: FileTreeNode): FileTreeNode => {
  if (node.isFile || node.children.length !== 1) {
    return node;
  }
  const only = node.children[0];
  if (only === undefined || only.isFile) {
    return node;
  }
  return { ...only, name: `${node.name}/${only.name}` };
};

const freezeDraft = (draft: DraftNode): FileTreeNode => {
  const children = frozenChildrenOf(draft);
  const self = draft.fileEntries.reduce(foldEntry, EMPTY_AGGREGATE);
  const aggregate = children.reduce(addChild, self);
  const leaf = draft.fileEntries.at(-1);
  const extras: NodeExtras = {
    streams: leaf?.streams ?? {},
    ...(leaf?.errorCode === undefined ? {} : { errorCode: leaf.errorCode }),
    ...(leaf?.tools === undefined ? {} : { tools: leaf.tools }),
  };
  return collapse(
    makeNode(
      { name: draft.name, path: draft.path, isFile: leaf !== undefined, children },
      aggregate,
      extras,
    ),
  );
};

const freezeRoot = (draft: DraftNode): FileTreeNode => {
  const children = frozenChildrenOf(draft);
  const self = draft.fileEntries.reduce(foldEntry, EMPTY_AGGREGATE);
  const aggregate = children.reduce(addChild, self);
  return makeNode({ name: "", path: "", isFile: false, children }, aggregate, { streams: {} });
};

/** Build a directory tree; counts on every node include nested files. */
export const buildTree = (files: readonly FileTreeEntry[]): FileTreeNode =>
  freezeRoot(buildRootDraft(files));
