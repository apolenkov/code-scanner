/** Ancestor expansion plus per-folder paging for the file tree: what
 * `useTreeState` needs to reveal a selected path. Split from
 * use-tree-state.ts for the lint budget. */

import { displayPath } from "@codescan/viewer";
import { type Dispatch, type SetStateAction, useCallback, useState } from "react";

import type { FileTreeNode } from "../../model/files/tree/file-tree.js";
import { CHILD_LIMIT } from "../../model/files/tree/tree-visible.js";

export type SetOpen = Dispatch<SetStateAction<ReadonlySet<string>>>;

interface AncestorExpand {
  readonly expandAncestors: (path: string) => void;
}

/** Parent folders of a file or folder path, excluding the path itself. */
const ancestorsOf = (path: string): readonly string[] => {
  const parts = displayPath(path)
    .split("/")
    .filter((part) => part.length > 0);
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join("/"));
};

interface EnsureVisibleDeps {
  readonly root: FileTreeNode;
  readonly target: string;
  readonly ensureShown: (path: string, count: number) => void;
}

const ensureNodeVisible = (node: FileTreeNode, deps: EnsureVisibleDeps): void => {
  if (node.isFile) {
    return;
  }
  const label = displayPath(deps.target);
  const index = node.children.findIndex(
    (child) => deps.target === child.path || (!child.isFile && label.startsWith(`${child.path}/`)),
  );
  if (index === -1) {
    return;
  }
  if (node.path !== "") {
    deps.ensureShown(node.path, index + 1);
  }
  const next = node.children.at(index);
  if (next !== undefined && next.path !== deps.target) {
    ensureNodeVisible(next, deps);
  }
};

/** Paging caps hiding the selected path: walk down the target through
 * merged folders, lifting each cap past the child's index. Raw children
 * are a superset of any filtered view, so the raw index always suffices. */
const ensurePathVisible = (deps: EnsureVisibleDeps): void => {
  ensureNodeVisible(deps.root, deps);
};

export interface AncestorExpandArgs {
  readonly open: ReadonlySet<string>;
  readonly setOpen: SetOpen;
  readonly folders: readonly string[];
  readonly root: FileTreeNode;
  readonly ensureShown: (path: string, count: number) => void;
}

/** Ancestor expansion for a selected file: merges, never replaces.
 * Idempotent: already-open ancestors produce no state update, so reveal
 * retries on live ticks settle instead of re-rendering forever. */
export const useAncestorExpand = ({
  open,
  setOpen,
  folders,
  root,
  ensureShown,
}: AncestorExpandArgs): AncestorExpand => {
  const expandAncestors = useCallback(
    (path: string): void => {
      ensurePathVisible({ root, target: path, ensureShown });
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
