/** Stable key for a visible tree row. */
import type { VisibleRow } from "../../../model/tools-summary/tree-visible.js";

export const rowKey = (row: VisibleRow): string =>
  row.more === undefined ? row.node.path : `${row.node.path}#more`;
