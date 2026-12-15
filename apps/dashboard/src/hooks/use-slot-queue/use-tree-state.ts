/** Open-folder set behind the file tree: problem-first default,
 * localStorage persistence (`cs.tree.<scanId>`, capped at 500 entries),
 * expand-all confirmation past 500 folders and per-folder paging. */

import type { Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { FileTreeNode } from "../../model/file-adapter/file-tree.js";
import type { FailedTool, TreeFilter } from "../../model/tools-summary/tree-visible.js";
import { problemPaths } from "../../model/tools-summary/tree-visible.js";
import { type SetOpen, useAncestorExpand, useShown } from "./use-tree-expand.js";

/** Entries kept per scan; hard cap so a huge manual opening never
 * evicts the rest of the origin's quota. */
const STORAGE_LIMIT = 500;

/** Expand-all past this many folders needs inline confirmation —
 * mounting thousands of rows at once is a visible freeze. */
const CONFIRM_LIMIT = 500;

const treeStorageKey = (scanId: string): string => `cs.tree.${scanId}`;

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item): item is string => typeof item === "string");

const readStored = (key: string): Set<string> | null => {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const open = (parsed as { open?: unknown }).open;
    return isStringArray(open) ? new Set(open.slice(0, STORAGE_LIMIT)) : null;
  } catch {
    return null;
  }
};

const writeStored = (key: string, open: ReadonlySet<string>): void => {
  try {
    window.localStorage.setItem(key, JSON.stringify({ open: [...open].slice(0, STORAGE_LIMIT) }));
  } catch {
    // Private mode or a full quota: the tree keeps working in memory.
  }
};

const collectFolders = (root: FileTreeNode): string[] =>
  root.children.flatMap((child) => (child.isFile ? [] : [child.path, ...collectFolders(child)]));

export interface TreeState {
  readonly open: ReadonlySet<string>;
  readonly toggle: (path: string) => void;
  readonly collapseAll: () => void;
  readonly expandProblems: () => void;
  readonly expandAncestors: (path: string) => void;
  readonly requestExpandAll: () => void;
  readonly confirmExpandAll: () => void;
  readonly cancelExpandAll: () => void;
  readonly confirmExpand: boolean;
  readonly showMore: (path: string) => void;
  readonly shown: Readonly<Record<string, number>>;
  readonly filter: TreeFilter;
  readonly setFilter: (filter: TreeFilter) => void;
  readonly failedTool: FailedTool | null;
  readonly setFailedTool: (tool: FailedTool | null) => void;
  readonly focused: string | null;
  readonly setFocused: (path: string | null) => void;
  readonly folderCount: number;
  readonly openCount: number;
}

interface StoredOpenState {
  readonly open: ReadonlySet<string>;
  readonly seeded: boolean;
  readonly touched: boolean;
}

interface SeededOpen {
  readonly state: StoredOpenState;
  readonly setState: Dispatch<SetStateAction<StoredOpenState>>;
}

const useSeededOpen = (key: string, root: FileTreeNode): SeededOpen => {
  const [initial] = useState(() => readStored(key));
  const [stored, setState] = useState<StoredOpenState>(() => ({
    open: initial ?? problemPaths(root),
    seeded: initial !== null || root.files > 0,
    touched: false,
  }));
  // Files load after the first render: seed the problem-first default once the
  // tree has content, unless a stored or user-made choice already exists.
  const state =
    root.files > 0 && !stored.seeded
      ? { ...stored, open: problemPaths(root), seeded: true }
      : stored;
  if (state !== stored) {
    setState(state);
  }
  return { state, setState };
};

const usePersistedOpen = (key: string, state: StoredOpenState): void => {
  useEffect(() => {
    // The untouched default is never persisted: an empty set written before
    // the files arrived would otherwise win over the default on every reload.
    if (state.touched) {
      writeStored(key, state.open);
    }
  }, [key, state.open, state.touched]);
};

/** Persisted open set: stored value wins, problem ancestors are the
 * default for a scan opened the first time. */
const useStoredOpen = (
  scanId: string,
  root: FileTreeNode,
): {
  readonly open: ReadonlySet<string>;
  readonly setOpen: SetOpen;
} => {
  const key = treeStorageKey(scanId);
  const { state, setState } = useSeededOpen(key, root);
  const setOpen = useCallback<SetOpen>(
    (update) => {
      setState((current) => {
        const nextOpen = typeof update === "function" ? update(current.open) : update;
        return { ...current, open: nextOpen, seeded: true, touched: true };
      });
    },
    [setState],
  );
  usePersistedOpen(key, state);
  return { open: state.open, setOpen };
};

type OpenToggle = Pick<TreeState, "toggle" | "collapseAll" | "expandProblems">;

type OpenExpand = Pick<
  TreeState,
  "requestExpandAll" | "confirmExpandAll" | "cancelExpandAll" | "confirmExpand"
>;

/** Basic open/close over the persisted set. */
const useBasicOpen = (setOpen: SetOpen, root: FileTreeNode): OpenToggle => {
  const toggle = useCallback(
    (path: string): void => {
      setOpen((current) =>
        current.has(path)
          ? new Set([...current].filter((entry) => entry !== path))
          : new Set([...current, path]),
      );
    },
    [setOpen],
  );
  const collapseAll = useCallback((): void => {
    setOpen(new Set());
  }, [setOpen]);
  const expandProblems = useCallback((): void => {
    setOpen(problemPaths(root));
  }, [root, setOpen]);
  return { toggle, collapseAll, expandProblems };
};

/** Expand-all with inline confirmation past the folder limit. */
const useExpandActions = (
  setOpen: SetOpen,
  folders: readonly string[],
): OpenExpand & { readonly confirmExpand: boolean } => {
  const [confirmExpand, setConfirmExpand] = useState(false);
  const requestExpandAll = useCallback((): void => {
    if (folders.length > CONFIRM_LIMIT) {
      setConfirmExpand(true);
      return;
    }
    setOpen(new Set(folders));
  }, [folders, setConfirmExpand, setOpen]);
  const confirmExpandAll = useCallback((): void => {
    setConfirmExpand(false);
    setOpen(new Set(folders));
  }, [folders, setConfirmExpand, setOpen]);
  const cancelExpandAll = useCallback((): void => {
    setConfirmExpand(false);
  }, [setConfirmExpand]);
  return {
    requestExpandAll,
    confirmExpandAll,
    cancelExpandAll,
    confirmExpand,
  };
};

/** Open folders that still exist after catalog ticks. */
const useOpenCount = (open: ReadonlySet<string>, folders: readonly string[]): number =>
  useMemo(() => {
    const known = new Set(folders);
    return [...open].filter((path) => known.has(path)).length;
  }, [folders, open]);

type TreeFilters = Pick<
  TreeState,
  "filter" | "setFilter" | "failedTool" | "setFailedTool" | "focused" | "setFocused"
>;

const useTreeFilters = (): TreeFilters => {
  const [filter, setFilter] = useState<TreeFilter>("all");
  const [failedTool, setFailedTool] = useState<FailedTool | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  return { filter, setFilter, failedTool, setFailedTool, focused, setFocused };
};

export const useTreeState = ({
  scanId,
  root,
}: {
  readonly scanId: string;
  readonly root: FileTreeNode;
}): TreeState => {
  const { open, setOpen } = useStoredOpen(scanId, root);
  const { shown, showMore, ensureShown } = useShown();
  const filters = useTreeFilters();
  const folders = useMemo(() => collectFolders(root), [root]);
  const basic = useBasicOpen(setOpen, root);
  const ancestors = useAncestorExpand({ open, setOpen, folders, root, ensureShown });
  const expand = useExpandActions(setOpen, folders);
  const openCount = useOpenCount(open, folders);
  return {
    open,
    ...basic,
    ...ancestors,
    ...expand,
    showMore,
    shown,
    ...filters,
    folderCount: folders.length,
    openCount,
  };
};
