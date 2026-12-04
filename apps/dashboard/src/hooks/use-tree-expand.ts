/** Ancestor expansion plus per-folder paging for the file tree: what
 * `useTreeState` needs to reveal a selected path. Split from
 * use-tree-state.ts for the lint budget. */

import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useState,
} from "react";

import type { FileTreeNode } from "../model/file-tree.js";
import { CHILD_LIMIT } from "../model/tree-visible.js";

export type SetOpen = Dispatch<SetStateAction<ReadonlySet<string>>>;

interface AncestorExpand {
  readonly expandAncestors: (path: string) => void;
}

/** Parent folders of a file or folder path, excluding the path itself. */
const ancestorsOf = (path: string): readonly string[] => {
  const parts = path.split("/").filter((part) => part.length > 0);
  const ancestors: string[] = [];
  // eslint-disable-next-line no-restricted-syntax -- prefix index walk
  for (let index = 1; index < parts.length; index += 1) {
    ancestors.push(parts.slice(0, index).join("/"));
  }
  return ancestors;
};

/** Paging caps hiding the selected path: walk down the target through
 * merged folders, lifting each cap past the child's index. Raw children
 * are a superset of any filtered view, so the raw index always suffices. */
const ensurePathVisible = (
  root: FileTreeNode,
  target: string,
  ensureShown: (path: string, count: number) => void,
): void => {
  // eslint-disable-next-line no-restricted-syntax -- tree descent cursor
  let node: FileTreeNode = root;
  while (!node.isFile) {
    const index = node.children.findIndex(
      (child) => target === child.path || target.startsWith(`${child.path}/`),
    );
    if (index === -1) {
      return;
    }
    if (node.path !== "") {
      ensureShown(node.path, index + 1);
    }
    const next = node.children[index];
    if (next === undefined || next.path === target) {
      return;
    }
    node = next;
  }
};

/** Ancestor expansion for a selected file: merges, never replaces.
 * Idempotent: already-open ancestors produce no state update, so reveal
 * retries on live ticks settle instead of re-rendering forever. */
export const useAncestorExpand = (
  open: ReadonlySet<string>,
  setOpen: SetOpen,
  folders: readonly string[],
  root: FileTreeNode,
  ensureShown: (path: string, count: number) => void,
): AncestorExpand => {
  const expandAncestors = useCallback(
    (path: string): void => {
      ensurePathVisible(root, path, ensureShown);
      const known = new Set(folders);
      const missing = ancestorsOf(path).filter(
        (ancestor) => known.has(ancestor) && !open.has(ancestor),
      );
      if (missing.length === 0) {
        return;
      }
      setOpen((current) => new Set([...current, ...missing]));
    },
    [folders, open, setOpen, root, ensureShown],
  );
  return { expandAncestors };
};

/** Per-folder paging of long child lists. */
export const useShown = (): {
  readonly shown: Readonly<Record<string, number>>;
  readonly showMore: (path: string) => void;
  readonly ensureShown: (path: string, count: number) => void;
} => {
  const [shown, setShown] = useState<Readonly<Record<string, number>>>({});
  const showMore = useCallback((path: string): void => {
    setShown((current) => ({
      ...current,
      [path]: (current[path] ?? CHILD_LIMIT) + CHILD_LIMIT,
    }));
  }, []);
  const ensureShown = useCallback((path: string, count: number): void => {
    setShown((current) => {
      if ((current[path] ?? CHILD_LIMIT) >= count) {
        return current;
      }
      return { ...current, [path]: count };
    });
  }, []);
  return { shown, showMore, ensureShown };
};
