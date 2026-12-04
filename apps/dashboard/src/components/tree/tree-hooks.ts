/** Pane-private hooks: memoized tree model, row activation, roving
 * focus, element registry and keyboard wiring. */

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
} from "react";

import { useTreeKeyboard } from "../../hooks/use-tree-keyboard.js";
import type { TreeState } from "../../hooks/use-tree-state.js";
import { useTreeState } from "../../hooks/use-tree-state.js";
import { buildFileTree, toTreeEntries } from "../../model/file-tree.js";
import { countPlannedByFolder } from "../../model/folder-progress.js";
import type { VisibleRow } from "../../model/tree-visible.js";
import {
  type FailedTool,
  flattenVisible,
  type TreeFilter,
} from "../../model/tree-visible.js";
import { rowKey } from "./tree-keys.js";
import { useSelectedSync } from "./tree-selected-sync.js";

type Findings = readonly {
  readonly paths: readonly string[];
  readonly severity: string;
}[];

/** Flat visible rows, deferred so a live catalog swap never blocks input. */
export const useVisibleRows = (
  root: ReturnType<typeof buildFileTree>,
  open: TreeState["open"],
  filter: TreeFilter,
  query: string,
  shown: TreeState["shown"],
  failedTool?: FailedTool | null,
  ossTools?: readonly string[],
) => {
  const rows = useMemo(
    () =>
      flattenVisible(root, open, filter, query, shown, failedTool, ossTools),
    [root, open, filter, query, shown, failedTool, ossTools],
  );
  return useDeferredValue(rows);
};

/** Deferred query plus planned-scope map for the ready pane. */
export const useReadyExtras = (
  query: string,
  plannedPaths: readonly string[] | undefined,
  plannedTruncated: boolean | undefined,
  selectedStreams: readonly string[] | undefined,
  truncated: boolean | undefined,
  ossTools?: readonly string[],
) => ({
  deferredQuery: useDeferredValue(query),
  plannedByFolder: usePlannedMap(plannedPaths, plannedTruncated),
  ...(selectedStreams === undefined ? {} : { selectedStreams }),
  ...(truncated === true ? { truncated } : {}),
  ...(ossTools === undefined ? {} : { ossTools }),
});

/** Effective tree filters: controlled props win over the shared state. */
export const usePaneFilters = (
  controlledFilter: TreeFilter | undefined,
  controlledOnFilterChange: ((filter: TreeFilter) => void) | undefined,
  controlledFailedTool: FailedTool | null | undefined,
  controlledOnFailedToolChange: ((tool: FailedTool | null) => void) | undefined,
  state: TreeState,
) => ({
  filter: controlledFilter ?? state.filter,
  onFilterChange: controlledOnFilterChange ?? state.setFilter,
  failedTool: controlledFailedTool ?? state.failedTool,
  onFailedToolChange: controlledOnFailedToolChange ?? state.setFailedTool,
});

const activeKeyOf = (
  rows: readonly VisibleRow[],
  focused: string | null,
  selected: string | null,
): string | null => {
  const keys = new Set(rows.map(rowKey));
  const candidate = focused ?? selected;
  if (candidate !== null && keys.has(candidate)) {
    return candidate;
  }
  const first = rows[0];
  return first === undefined ? null : rowKey(first);
};

/** Row wiring for the ARIA tree: active key, refs, keyboard, sync. */
export const useBodyWiring = (
  state: TreeState,
  rows: readonly VisibleRow[],
  selected: string | null,
  onSelect: (path: string) => void,
) => {
  const activeKey = activeKeyOf(rows, state.focused, selected);
  const { registerRef, focusElement, scrollToKey } = useRegisteredRefs();
  const onAction = useRowAction(state, onSelect);
  const onTreeFocus = useRovingFocus(state);
  const { onKeyDown } = useBodyKeyboard({
    state,
    rows,
    activeKey,
    onSelect,
    focusElement,
  });
  useSelectedSync(state, selected, rows);
  useSelectedScroll(selected, rows, scrollToKey);
  return { activeKey, registerRef, onAction, onTreeFocus, onKeyDown };
};

/** Memoized tree model plus its open-state behind one hook. */
export const useTreeModel = (
  scanId: string,
  files: readonly { readonly path: string; readonly verdict: string }[],
  findings: Findings,
): {
  readonly root: ReturnType<typeof buildFileTree>;
  readonly state: TreeState;
} => {
  const entries = useMemo(
    () => toTreeEntries(files, findings),
    [files, findings],
  );
  const root = useMemo(() => buildFileTree(entries), [entries]);
  const state = useTreeState({ scanId, root });
  return { root, state };
};

/** Row activation: paging, selection, folder toggle owns the chevron only.
 * A folder row click selects the folder (inspector summary) — expanding
 * stays on the chevron and the Left/Right arrows. */
const useRowAction = (
  state: TreeState,
  onSelect: (path: string) => void,
): ((row: VisibleRow) => void) =>
  useCallback(
    (row: VisibleRow): void => {
      if (row.more !== undefined) {
        state.showMore(row.node.path);
        return;
      }
      state.setFocused(row.node.path);
      onSelect(row.node.path);
    },
    [onSelect, state],
  );

/** Roving focus follows mouse and Tab into the active row. */
const useRovingFocus = (state: TreeState) => {
  const focused = state.focused;
  const setFocused = state.setFocused;
  return useCallback(
    (event: React.FocusEvent): void => {
      if (!(event.target instanceof HTMLElement)) {
        return;
      }
      const anchor = event.target.closest("[data-path]");
      if (!(anchor instanceof HTMLElement)) {
        return;
      }
      const key = anchor.dataset.path;
      if (key !== undefined && key !== focused) {
        setFocused(key);
      }
    },
    [focused, setFocused],
  );
};

const useRegisteredRefs = () => {
  const refs = useRef(new Map<string, HTMLDivElement>());
  const registerRef = useCallback(
    (key: string, element: HTMLDivElement | null): void => {
      if (element === null) {
        refs.current.delete(key);
      } else {
        refs.current.set(key, element);
      }
    },
    [],
  );
  const focusElement = useCallback((key: string): void => {
    refs.current.get(key)?.focus();
  }, []);
  const scrollToKey = useCallback((key: string): void => {
    const element = refs.current.get(key);
    if (element !== undefined && typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ block: "nearest" });
    }
  }, []);
  return { registerRef, focusElement, scrollToKey };
};

interface BodyKeyboard {
  readonly state: TreeState;
  readonly rows: readonly VisibleRow[];
  readonly activeKey: string | null;
  readonly onSelect: (path: string) => void;
  readonly focusElement: (key: string) => void;
}

/** Keyboard wiring plus external selection following. */
const useBodyKeyboard = ({
  state,
  rows,
  activeKey,
  onSelect,
  focusElement,
}: BodyKeyboard) => {
  const setFocused = state.setFocused;
  const keyboard = useTreeKeyboard({
    rows,
    activeKey,
    open: state.open,
    toggle: state.toggle,
    showMore: state.showMore,
    onSelect,
    setFocused,
    focusElement,
  });
  return { onKeyDown: keyboard.onKeyDown, setFocused };
};

const useSelectedScroll = (
  selected: string | null,
  rows: readonly VisibleRow[],
  scrollToKey: (key: string) => void,
): void => {
  const scrolled = useRef<string | null>(null);
  useEffect(() => {
    if (selected === null) {
      scrolled.current = null;
      return;
    }
    if (scrolled.current === selected) {
      return;
    }
    if (!rows.some((row) => row.node.path === selected)) {
      return;
    }
    scrolled.current = selected;
    scrollToKey(selected);
  }, [selected, rows, scrollToKey]);
};

/** Planned files per folder; null without a complete plan (absent,
 * truncated, or 404 upstream) — then rows show no percent. */
const usePlannedMap = (
  plannedPaths: readonly string[] | undefined,
  plannedTruncated: boolean | undefined,
): ReadonlyMap<string, number> | null =>
  useMemo(
    () =>
      plannedPaths === undefined || plannedTruncated === true
        ? null
        : countPlannedByFolder(plannedPaths),
    [plannedPaths, plannedTruncated],
  );
