/** Flat visible rows over a FileTreeNode: filtering, search, the
 * 200-children cap and the default "expand problems" opening set. */

import { displayPath, pathPrefixes } from "@codescan/viewer";

import type { FileTreeNode } from "./file-tree.js";

/** Children shown per folder before the "show next" row appears. */
export const CHILD_LIMIT = 200;

export type TreeFilter = "all" | "problems" | "errors" | "skipped" | "failed-tool";

/** Tool picker behind the Failed-tool filter — gitleaks and FIO read
 * the oss stream until the server reports per-tool states. */
export type FailedTool = "agw" | "pi" | "gitleaks" | "fio";

/** One rendered row. `more` marks the synthetic "Show next 200" row —
 * `node` is then the capped folder, `shown`/`total` its child counts. */
export interface VisibleRow {
  readonly node: FileTreeNode;
  readonly level: number;
  readonly setsize: number;
  readonly posinset: number;
  readonly more?: { readonly shown: number; readonly total: number };
}

const toolStreamOf = (tool: FailedTool): string =>
  tool === "gitleaks" || tool === "fio" ? "oss" : tool;

interface MatchContext {
  readonly filter: TreeFilter;
  readonly query: string;
  readonly folder: string | undefined;
  readonly failedTool: FailedTool | null | undefined;
  readonly ossTools: readonly string[] | undefined;
}

/** Files a tool failed on: one tool when picked, any error otherwise.
 * An unselected oss subtool never matches, even on an oss error. */
const toolFailed = (node: FileTreeNode, context: MatchContext): boolean => {
  if (!node.isFile) {
    return false;
  }
  if (context.failedTool === undefined || context.failedTool === null) {
    return node.errors > 0 || Object.values(node.streams).includes("error");
  }
  const tool = context.failedTool;
  if (
    (tool === "gitleaks" || tool === "fio") &&
    context.ossTools !== undefined &&
    !context.ossTools.includes(tool)
  ) {
    return false;
  }
  return node.streams[toolStreamOf(tool)] === "error";
};

const filterMatch = (node: FileTreeNode, context: MatchContext): boolean => {
  switch (context.filter) {
    case "all":
      return true;
    case "problems":
      return node.errors > 0 || node.findings > 0;
    case "errors":
      return node.errors > 0;
    case "skipped":
      return node.skipped > 0;
    case "failed-tool":
      return toolFailed(node, context);
  }
};

const queryOf = (query: string): string => query.trim().toLowerCase();

/** Selecting "expand problems here" uses the exact folder key. Free
 * text search still uses readable paths. */
const matchesQuery = (path: string, context: MatchContext): boolean =>
  context.folder === undefined
    ? context.query === "" || displayPath(path).toLowerCase().includes(context.query)
    : pathPrefixes(path).slice(0, -1).includes(context.folder);

const fileVisible = (node: FileTreeNode, context: MatchContext): boolean =>
  node.isFile && filterMatch(node, context) && matchesQuery(node.path, context);

/** Folders shown: at least one visible descendant. A folder whose own
 * path matches the query but has no matching descendant stays hidden —
 * the match is always a file the user can open. */
const folderVisible = (node: FileTreeNode, context: MatchContext): boolean =>
  !node.isFile && node.children.some((child) => childVisible(child, context));

const childVisible = (child: FileTreeNode, context: MatchContext): boolean =>
  child.isFile ? fileVisible(child, context) : folderVisible(child, context);

const visibleChildren = (node: FileTreeNode, context: MatchContext): readonly FileTreeNode[] =>
  node.children.filter((child) => childVisible(child, context));

interface WalkContext {
  readonly open: ReadonlySet<string>;
  readonly shown: Readonly<Record<string, number>>;
  readonly match: MatchContext;
}

const childrenRows = (node: FileTreeNode, level: number, context: WalkContext): VisibleRow[] => {
  const children = visibleChildren(node, context.match);
  const cap = context.shown[node.path] ?? CHILD_LIMIT;
  const capped = children.length > cap;
  const slice = capped ? children.slice(0, cap) : children;
  const setsize = slice.length + (capped ? 1 : 0);
  const rows = slice.flatMap((child, index) => [
    { node: child, level, setsize, posinset: index + 1 },
    ...openRows(child, level, context),
  ]);
  return capped
    ? [
        ...rows,
        {
          node,
          level,
          setsize,
          posinset: slice.length + 1,
          more: { shown: cap, total: children.length },
        },
      ]
    : rows;
};

/** Recurse into an already-pushed folder row when it reads as open.
 * A non-empty query auto-expands every ancestor of a match. */
const openRows = (node: FileTreeNode, level: number, context: WalkContext): VisibleRow[] => {
  if (node.isFile) {
    return [];
  }
  if (
    context.match.query === "" &&
    context.match.folder === undefined &&
    !context.open.has(node.path)
  ) {
    return [];
  }
  return childrenRows(node, level + 1, context);
};

export interface FlattenVisibleInput {
  readonly root: FileTreeNode;
  readonly open: ReadonlySet<string>;
  readonly filter: TreeFilter;
  readonly query: string;
  readonly folder?: string;
  readonly shown?: Readonly<Record<string, number>>;
  readonly failedTool?: FailedTool | null;
  readonly ossTools?: readonly string[];
}

const knownFolder = (root: FileTreeNode, key?: string): string | undefined => {
  if (key === undefined || key === "") return undefined;
  const pending = [root];
  for (const node of pending) {
    if (node.path === key) return key;
    node.children.forEach((child) => {
      if (!child.isFile) pending.push(child);
    });
  }
  return undefined;
};

/** Flatten the visible rows: root children at level 1, open folders
 * recurse, search auto-expands every ancestor of a match. */
export const flattenVisible = (input: FlattenVisibleInput): VisibleRow[] => {
  const match: MatchContext = {
    filter: input.filter,
    query: queryOf(input.query),
    folder: knownFolder(input.root, input.folder),
    failedTool: input.failedTool,
    ossTools: input.ossTools,
  };
  const context: WalkContext = { open: input.open, shown: input.shown ?? {}, match };
  const roots = visibleChildren(input.root, match);
  return roots.flatMap((child, index) => [
    { node: child, level: 1, setsize: roots.length, posinset: index + 1 },
    ...openRows(child, 1, context),
  ]);
};

const PROBLEM_WORST: ReadonlySet<string> = new Set(["error", "high"]);

/** Default opening set: every folder on the path to an error or
 * high-severity file, so collapsed state still surfaces the worst. */
export const problemPaths = (root: FileTreeNode): Set<string> => {
  const collect = (node: FileTreeNode, ancestors: readonly string[]): readonly string[] => {
    if (node.isFile) {
      return PROBLEM_WORST.has(node.worst) ? ancestors : [];
    }
    const next = node.path === "" ? ancestors : [...ancestors, node.path];
    return node.children.flatMap((child) => collect(child, next));
  };
  return new Set(collect(root, []));
};
