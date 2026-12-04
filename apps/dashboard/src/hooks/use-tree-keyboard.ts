/** ARIA-tree keyboard for the flat file-tree rows: arrows, Home/End,
 * `*`, Enter/Space and type-ahead. Focus follows the focused key through
 * the pane's element registry. */

import { rowKey } from "../components/tree/tree-keys.js";
import type { VisibleRow } from "../model/tree-visible.js";
import { type TypeAhead, useTypeAhead } from "./use-type-ahead.js";

interface TreeKeyboardDeps {
  readonly rows: readonly VisibleRow[];
  readonly activeKey: string | null;
  readonly open: ReadonlySet<string>;
  readonly toggle: (path: string) => void;
  readonly showMore: (path: string) => void;
  readonly onSelect: (path: string) => void;
  readonly setFocused: (key: string | null) => void;
  readonly focusElement: (key: string) => void;
}

const rowIndexOf = (rows: readonly VisibleRow[], key: string | null): number =>
  key === null ? -1 : rows.findIndex((row) => rowKey(row) === key);

const targetKeyOf = (
  event: React.KeyboardEvent,
  fallback: string | null,
): string | null => {
  if (!(event.target instanceof HTMLElement)) {
    return fallback;
  }
  const anchor = event.target.closest("[data-path]");
  if (!(anchor instanceof HTMLElement)) {
    return fallback;
  }
  return anchor.dataset.path ?? fallback;
};

/** Nearest visible ancestor: first earlier row one level up. */
const parentKeyOf = (
  rows: readonly VisibleRow[],
  index: number,
): string | null => {
  const level = rows[index]?.level ?? 1;
  // eslint-disable-next-line no-restricted-syntax -- backward linear scan
  for (let at = index - 1; at >= 0; at -= 1) {
    const row = rows[at];
    if (row !== undefined && row.level < level && row.more === undefined) {
      return rowKey(row);
    }
  }
  return null;
};

const focusRow = (deps: TreeKeyboardDeps, index: number): void => {
  const row = deps.rows[index];
  if (row === undefined) {
    return;
  }
  const key = rowKey(row);
  deps.setFocused(key);
  deps.focusElement(key);
};

const move = (deps: TreeKeyboardDeps, index: number, delta: number): void => {
  if (deps.rows.length === 0) {
    return;
  }
  const next = index === -1 ? 0 : index + delta;
  focusRow(deps, Math.min(Math.max(next, 0), deps.rows.length - 1));
};

const diveRight = (deps: TreeKeyboardDeps, index: number): void => {
  const row = deps.rows[index];
  if (row === undefined || row.more !== undefined || row.node.isFile) {
    return;
  }
  if (!deps.open.has(row.node.path)) {
    deps.toggle(row.node.path);
    return;
  }
  const child = deps.rows[index + 1];
  if (child?.level === row.level + 1) {
    focusRow(deps, index + 1);
  }
};

const ascendLeft = (deps: TreeKeyboardDeps, index: number): void => {
  const row = deps.rows[index];
  if (row?.more !== undefined) {
    deps.setFocused(row.node.path);
    deps.focusElement(row.node.path);
    return;
  }
  if (row !== undefined && !row.node.isFile && deps.open.has(row.node.path)) {
    deps.toggle(row.node.path);
    return;
  }
  const parent = parentKeyOf(deps.rows, index);
  if (parent !== null) {
    deps.setFocused(parent);
    deps.focusElement(parent);
  }
};

const activateRow = (deps: TreeKeyboardDeps, index: number): void => {
  const row = deps.rows[index];
  if (row === undefined) {
    return;
  }
  if (row.more !== undefined) {
    deps.showMore(row.node.path);
    return;
  }
  // Files and folders both select (inspector shows the file or the
  // folder summary); expanding stays on the chevron and Left/Right.
  deps.onSelect(row.node.path);
  focusRow(deps, index);
};

/** `*` opens every closed folder on the focused row's level. */
const expandSiblings = (deps: TreeKeyboardDeps, index: number): void => {
  const level = deps.rows[index]?.level;
  for (const sibling of deps.rows) {
    if (
      sibling.level === level &&
      sibling.more === undefined &&
      !sibling.node.isFile &&
      !deps.open.has(sibling.node.path)
    ) {
      deps.toggle(sibling.node.path);
    }
  }
};

const applyHit = (deps: TreeKeyboardDeps, hit: string): void => {
  deps.setFocused(hit);
  deps.focusElement(hit);
};

const maybeTypeAhead = (
  ahead: TypeAhead,
  event: React.KeyboardEvent,
  index: number,
): void => {
  if (
    event.key.length === 1 &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  ) {
    ahead.advance(event.key, index);
  }
};

/** Dispatch one key; true when the key belongs to the tree and the
 * browser default (scroll, button activation) must not run. */
const dispatchKey = (
  deps: TreeKeyboardDeps,
  ahead: TypeAhead,
  event: React.KeyboardEvent,
  index: number,
): boolean => {
  switch (event.key) {
    case "ArrowDown":
      move(deps, index, 1);
      return true;
    case "ArrowUp":
      move(deps, index, -1);
      return true;
    case "Home":
      focusRow(deps, 0);
      return true;
    case "End":
      focusRow(deps, deps.rows.length - 1);
      return true;
    case "ArrowRight":
      diveRight(deps, index);
      return true;
    case "ArrowLeft":
      ascendLeft(deps, index);
      return true;
    case "Enter":
    case " ":
      activateRow(deps, index);
      return true;
    case "*":
      expandSiblings(deps, index);
      return true;
    default:
      maybeTypeAhead(ahead, event, index);
      return false;
  }
};

export const useTreeKeyboard = (deps: TreeKeyboardDeps) => {
  const ahead = useTypeAhead(deps.rows, (hit: string) => applyHit(deps, hit));

  const onKeyDown = (event: React.KeyboardEvent): void => {
    const index = rowIndexOf(deps.rows, targetKeyOf(event, deps.activeKey));
    if (dispatchKey(deps, ahead, event, index)) {
      event.preventDefault();
    }
  };

  return { onKeyDown };
};
