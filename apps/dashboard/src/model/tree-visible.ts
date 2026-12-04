/** Flat visible rows over a FileTreeNode: filtering, search, the
 * 200-children cap and the default "expand problems" opening set. */

import type { FileTreeNode } from "./file-tree.js";

/** Children shown per folder before the "show next" row appears. */
export const CHILD_LIMIT = 200;

export type TreeFilter =
  "all" | "problems" | "errors" | "skipped" | "failed-tool";

/** Tool picker behind the Failed-tool filter — gitleaks and FIO read
 * the oss stream until the server reports per-tool states (P2). */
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

/** Files a tool failed on: one tool when picked, any error otherwise.
 * An unselected oss subtool never matches, even on an oss error. */
const toolFailed = (
  node: FileTreeNode,
  tool: FailedTool | null | undefined,
  ossTools?: readonly string[],
): boolean => {
  if (!node.isFile) {
    return false;
  }
  if (tool === undefined || tool === null) {
    return node.errors > 0 || Object.values(node.streams).includes("error");
  }
  if (
    (tool === "gitleaks" || tool === "fio") &&
    ossTools !== undefined &&
    !ossTools.includes(tool)
  ) {
    return false;
  }
  return node.streams[toolStreamOf(tool)] === "error";
};

const filterMatch = (
  node: FileTreeNode,
  filter: TreeFilter,
  failedTool?: FailedTool | null,
  ossTools?: readonly string[],
): boolean => {
  switch (filter) {
    case "all":
      return true;
    case "problems":
      return node.errors > 0 || node.findings > 0;
    case "errors":
      return node.errors > 0;
    case "skipped":
      return node.skipped > 0;
    case "failed-tool":
      return toolFailed(node, failedTool, ossTools);
  }
};

const queryOf = (query: string): string => query.trim().toLowerCase();

/** Files shown under the active filter and query. */
const fileVisible = (
  node: FileTreeNode,
  filter: TreeFilter,
  query: string,
  failedTool?: FailedTool | null,
  ossTools?: readonly string[],
): boolean =>
  node.isFile &&
  filterMatch(node, filter, failedTool, ossTools) &&
  (query === "" || node.path.toLowerCase().includes(query));

/** Folders shown: at least one visible descendant. A folder whose own
 * path matches the query but has no matching descendant stays hidden —
 * the match is always a file the user can open. */
const folderVisible = (
  node: FileTreeNode,
  filter: TreeFilter,
  query: string,
  failedTool?: FailedTool | null,
  ossTools?: readonly string[],
): boolean =>
  !node.isFile &&
  node.children.some((child) =>
    childVisible(child, filter, query, failedTool, ossTools),
  );

const childVisible = (
  child: FileTreeNode,
  filter: TreeFilter,
  query: string,
  failedTool?: FailedTool | null,
  ossTools?: readonly string[],
): boolean =>
  child.isFile
    ? fileVisible(child, filter, query, failedTool, ossTools)
    : folderVisible(child, filter, query, failedTool, ossTools);

const visibleChildren = (
  node: FileTreeNode,
  filter: TreeFilter,
  query: string,
  failedTool?: FailedTool | null,
  ossTools?: readonly string[],
): readonly FileTreeNode[] =>
  node.children.filter((child) =>
    childVisible(child, filter, query, failedTool, ossTools),
  );

interface LevelArgs {
  readonly open: ReadonlySet<string>;
  readonly filter: TreeFilter;
  readonly query: string;
  readonly shown: Readonly<Record<string, number>>;
  readonly failedTool?: FailedTool | null;
  readonly ossTools?: readonly string[];
}

/** A folder's row is pushed by its own level; this pushes the open
 * folder's children (capped, with a trailing "show next" row). */
const pushChildren = (
  rows: VisibleRow[],
  node: FileTreeNode,
  level: number,
  args: LevelArgs,
): void => {
  const children = visibleChildren(
    node,
    args.filter,
    args.query,
    args.failedTool,
    args.ossTools,
  );
  const cap = args.shown[node.path] ?? CHILD_LIMIT;
  const capped = children.length > cap;
  const slice = capped ? children.slice(0, cap) : children;
  const setsize = slice.length + (capped ? 1 : 0);
  slice.forEach((child, index) => {
    rows.push({ node: child, level, setsize, posinset: index + 1 });
    pushOpen(rows, child, level, args);
  });
  if (capped) {
    rows.push({
      node,
      level,
      setsize,
      posinset: slice.length + 1,
      more: { shown: cap, total: children.length },
    });
  }
};

/** Recurse into an already-pushed folder row when it reads as open.
 * A non-empty query auto-expands every ancestor of a match. */
const pushOpen = (
  rows: VisibleRow[],
  node: FileTreeNode,
  level: number,
  args: LevelArgs,
): void => {
  if (node.isFile) {
    return;
  }
  if (args.query === "" && !args.open.has(node.path)) {
    return;
  }
  pushChildren(rows, node, level + 1, args);
};

/** Flatten the visible rows: root children at level 1, open folders
 * recurse, search auto-expands every ancestor of a match. */
export const flattenVisible = (
  root: FileTreeNode,
  open: ReadonlySet<string>,
  filter: TreeFilter,
  query: string,
  shown: Readonly<Record<string, number>> = {},
  failedTool?: FailedTool | null,
  ossTools?: readonly string[],
): VisibleRow[] => {
  const rows: VisibleRow[] = [];
  const args: LevelArgs = {
    open,
    filter,
    query: queryOf(query),
    shown,
    ...(failedTool === undefined || failedTool === null ? {} : { failedTool }),
    ...(ossTools === undefined ? {} : { ossTools }),
  };
  root.children
    .filter((child) =>
      childVisible(child, filter, args.query, failedTool, ossTools),
    )
    .forEach((child, index, siblings) => {
      rows.push({
        node: child,
        level: 1,
        setsize: siblings.length,
        posinset: index + 1,
      });
      pushOpen(rows, child, 1, args);
    });
  return rows;
};

const PROBLEM_WORST: ReadonlySet<string> = new Set(["error", "high"]);

/** Default opening set: every folder on the path to an error or
 * high-severity file, so collapsed state still surfaces the worst. */
export const problemPaths = (root: FileTreeNode): Set<string> => {
  const open = new Set<string>();
  const visit = (node: FileTreeNode, ancestors: readonly string[]): void => {
    if (node.isFile) {
      if (PROBLEM_WORST.has(node.worst)) {
        for (const ancestor of ancestors) {
          open.add(ancestor);
        }
      }
      return;
    }
    const next = node.path === "" ? ancestors : [...ancestors, node.path];
    for (const child of node.children) {
      visit(child, next);
    }
  };
  visit(root, []);
  return open;
};
