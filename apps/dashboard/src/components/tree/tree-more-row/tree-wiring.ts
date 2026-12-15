/** Row wiring for the ARIA tree: active key, container lookup, roving
 * focus, keyboard and selection reveal/scroll sync. */

import { useCallback, useEffect, useReducer, useRef } from "react";

import { useTreeKeyboard } from "../../../hooks/use-slot-queue/use-tree-keyboard.js";
import type { TreeState } from "../../../hooks/use-slot-queue/use-tree-state.js";
import type { VisibleRow } from "../../../model/tools-summary/tree-visible.js";
import { rowKey } from "../tool-chips/tree-keys.js";
import { useSelectedSync } from "./tree-selected-sync.js";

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

interface BodyWiringInput {
  readonly state: TreeState;
  readonly rows: readonly VisibleRow[];
  readonly selected: string | null;
  readonly onSelect: (path: string) => void;
}

export interface BodyWiring {
  readonly activeKey: string | null;
  readonly treeRef: React.RefObject<HTMLDivElement | null>;
  readonly onAction: (row: VisibleRow) => void;
  readonly onTreeFocus: (event: React.FocusEvent) => void;
  readonly onKeyDown: (event: React.KeyboardEvent) => void;
}

/** Row wiring for the ARIA tree: active key, refs, keyboard, sync. */
export const useBodyWiring = ({ state, rows, selected, onSelect }: BodyWiringInput): BodyWiring => {
  const activeKey = activeKeyOf(rows, state.focused, selected);
  const { treeRef, focusElement, scrollToKey } = useTreeContainer();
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
  return { activeKey, treeRef, onAction, onTreeFocus, onKeyDown };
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

const elementByKey = (container: HTMLElement | null, key: string): HTMLElement | undefined =>
  container === null
    ? undefined
    : [...container.querySelectorAll<HTMLElement>("[data-path]")].find(
        (element) => element.dataset.path === key,
      );

const useTreeContainer = () => {
  const treeRef = useRef<HTMLDivElement>(null);
  const focusElement = useCallback((key: string): void => {
    elementByKey(treeRef.current, key)?.focus();
  }, []);
  const scrollToKey = useCallback((key: string): void => {
    const element = elementByKey(treeRef.current, key);
    if (element !== undefined && typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ block: "nearest" });
    }
  }, []);
  return { treeRef, focusElement, scrollToKey };
};

interface BodyKeyboard {
  readonly state: TreeState;
  readonly rows: readonly VisibleRow[];
  readonly activeKey: string | null;
  readonly onSelect: (path: string) => void;
  readonly focusElement: (key: string) => void;
}

/** Keyboard wiring plus external selection following. */
const useBodyKeyboard = ({ state, rows, activeKey, onSelect, focusElement }: BodyKeyboard) => {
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
  const [scrolled, markScrolled] = useReducer(
    (_current: string | null, next: string | null) => next,
    null,
  );
  useEffect(() => {
    if (selected === null) {
      if (scrolled !== null) markScrolled(null);
      return;
    }
    if (scrolled === selected) {
      return;
    }
    if (!rows.some((row) => row.node.path === selected)) {
      return;
    }
    markScrolled(selected);
    scrollToKey(selected);
  }, [selected, rows, scrollToKey, scrolled, markScrolled]);
};
