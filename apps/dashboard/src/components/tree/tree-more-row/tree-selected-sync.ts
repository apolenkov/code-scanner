/** Selection follow-up for the file tree: keyboard focus tracks the
 * selected path, while the reveal retry keeps expanding until the target
 * is actually on screen. Split from tree-hooks.ts for the lint budget. */

import { useEffect, useReducer } from "react";

import type { TreeState } from "../../../hooks/use-slot-queue/use-tree-state.js";
import type { VisibleRow } from "../../../model/tools-summary/tree-visible.js";

/** Keyboard focus follows selection changes only: a live catalog tick
 * must not drag the roving tabindex back onto the selected row while
 * the user moved it elsewhere with the arrows. */
const useSelectionFocus = (selected: string | null, setFocused: TreeState["setFocused"]): void => {
  useEffect(() => {
    if (selected !== null) {
      setFocused(selected);
    }
  }, [selected, setFocused]);
};

/** Reveal retry for live catalogs: expand on every tick until the target
 * path is actually visible, and only then mark it done. A tick that races
 * a not-yet-arrived file must not block the later one, and a finished
 * reveal never reopens a folder the user collapsed. */
const useRevealSelected = (
  state: TreeState,
  selected: string | null,
  rows: readonly VisibleRow[],
): void => {
  const [done, markDone] = useReducer((_current: string | null, next: string | null) => next, null);
  const folderCount = state.folderCount;
  const expandAncestors = state.expandAncestors;
  const targetVisible = rows.some((row) => row.node.path === selected);
  useEffect(() => {
    if (selected === null) {
      if (done !== null) markDone(null);
      return;
    }
    if (done === selected) {
      return;
    }
    expandAncestors(selected);
    if (targetVisible) {
      markDone(selected);
    }
  }, [selected, folderCount, expandAncestors, targetVisible, done, markDone]);
};

/** Focus plus reveal wiring for the tree body. */
export const useSelectedSync = (
  state: TreeState,
  selected: string | null,
  rows: readonly VisibleRow[],
): void => {
  useSelectionFocus(selected, state.setFocused);
  useRevealSelected(state, selected, rows);
};
