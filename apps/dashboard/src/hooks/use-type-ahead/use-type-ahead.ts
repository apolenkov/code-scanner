/** Cyclic type-ahead search over flat tree rows: typing `c` `l`
 * focuses the next visible name starting with "cl", wrapping past the
 * end. The buffer resets after a pause. */

import { useEffect, useState } from "react";

import { rowKey } from "../../components/tree/tool-chips/tree-keys.js";
import type { VisibleRow } from "../../model/tools-summary/tree-visible.js";

/** Keystrokes merge into one needle while they arrive within this pause. */
const TYPE_AHEAD_RESET_MS = 500;

/** Next visible name starting with the needle, wrapping past the end. */
const findTypeAhead = (
  rows: readonly VisibleRow[],
  index: number,
  needle: string,
): string | null => {
  const match = Array.from(
    { length: rows.length },
    (_, step) => rows[(index + step + 1) % rows.length],
  ).find(
    (row): row is VisibleRow =>
      row !== undefined && row.more === undefined && row.node.name.toLowerCase().startsWith(needle),
  );
  return match === undefined ? null : rowKey(match);
};

export interface TypeAhead {
  readonly advance: (char: string, index: number) => void;
}

interface AdvanceArgs {
  readonly buffer: string;
  readonly rows: readonly VisibleRow[];
  readonly char: string;
  readonly index: number;
  readonly applyHit: (key: string) => void;
  readonly setBuffer: (value: string) => void;
}

const advanceTypeAhead = ({
  buffer,
  rows,
  char,
  index,
  applyHit,
  setBuffer,
}: AdvanceArgs): void => {
  const lower = char.toLowerCase();
  const extended = buffer + lower;
  const extendedHit = findTypeAhead(rows, index, extended);
  if (extendedHit !== null) {
    setBuffer(extended);
    applyHit(extendedHit);
    return;
  }
  const singleHit = findTypeAhead(rows, index, lower);
  setBuffer(singleHit === null ? "" : lower);
  if (singleHit !== null) {
    applyHit(singleHit);
  }
};

export const useTypeAhead = (
  rows: readonly VisibleRow[],
  applyHit: (key: string) => void,
): TypeAhead => {
  const [buffer, setBuffer] = useState("");
  const [keyCount, setKeyCount] = useState(0);
  useEffect(() => {
    if (buffer === "") {
      return;
    }
    const timer = window.setTimeout(() => {
      setBuffer("");
    }, TYPE_AHEAD_RESET_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [buffer, keyCount]);
  return {
    advance(char: string, index: number): void {
      advanceTypeAhead({ buffer, rows, char, index, applyHit, setBuffer });
      setKeyCount((count) => count + 1);
    },
  };
};
