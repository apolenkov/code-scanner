/** Cyclic type-ahead search over flat tree rows: typing `c` `l`
 * focuses the next visible name starting with "cl", wrapping past the
 * end. The buffer resets after a pause. */

import { useEffect, useRef } from "react";

import { rowKey } from "../components/tree/tree-keys.js";
import type { VisibleRow } from "../model/tree-visible.js";

/** Keystrokes merge into one needle while they arrive within this pause. */
const TYPE_AHEAD_RESET_MS = 500;

/** Next visible name starting with the needle, wrapping past the end. */
const findTypeAhead = (
  rows: readonly VisibleRow[],
  index: number,
  needle: string,
): string | null => {
  // eslint-disable-next-line no-restricted-syntax -- cyclic stepped scan
  for (let step = 1; step <= rows.length; step += 1) {
    const row = rows[(index + step) % rows.length];
    if (
      row !== undefined &&
      row.more === undefined &&
      row.node.name.toLowerCase().startsWith(needle)
    ) {
      return rowKey(row);
    }
  }
  return null;
};

export interface TypeAhead {
  readonly advance: (char: string, index: number) => void;
}

export const useTypeAhead = (
  rows: readonly VisibleRow[],
  applyHit: (key: string) => void,
): TypeAhead => {
  const buffer = useRef("");
  const timer = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      if (timer.current !== undefined) {
        window.clearTimeout(timer.current);
      }
    },
    [],
  );
  return {
    advance(char: string, index: number): void {
      const lower = char.toLowerCase();
      const extended = buffer.current + lower;
      if (timer.current !== undefined) {
        window.clearTimeout(timer.current);
      }
      timer.current = window.setTimeout(() => {
        buffer.current = "";
      }, TYPE_AHEAD_RESET_MS);
      const extendedHit = findTypeAhead(rows, index, extended);
      if (extendedHit !== null) {
        buffer.current = extended;
        applyHit(extendedHit);
        return;
      }
      const singleHit = findTypeAhead(rows, index, lower);
      buffer.current = singleHit === null ? "" : lower;
      if (singleHit !== null) {
        applyHit(singleHit);
      }
    },
  };
};
