/** Synthetic show-next row for tree paging. */
import { CHILD_LIMIT, type VisibleRow } from "../../model/tree-visible.js";
import { rowKey } from "./tree-keys.js";

const ROW_BUTTON_CLASSES =
  "cursor-pointer rounded-[2px] py-0.5 font-mono text-xs text-ink-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";

/** One indent step in px; rows indent per tree level. */
const INDENT_PX = 16;

interface MoreRowProps {
  readonly row: VisibleRow;
  readonly active: boolean;
  readonly onAction: (row: VisibleRow) => void;
  readonly onKeyDown: (event: React.KeyboardEvent) => void;
  readonly registerRef: (key: string, element: HTMLDivElement | null) => void;
}

export const MoreRow = (props: MoreRowProps) => {
  const { row, active, onAction, onKeyDown, registerRef } = props;
  const key = rowKey(row);
  const more = row.more ?? { shown: CHILD_LIMIT, total: CHILD_LIMIT };
  const remaining = more.total - more.shown;
  return (
    <div
      role="treeitem"
      aria-level={row.level}
      aria-setsize={row.setsize}
      aria-posinset={row.posinset}
      aria-selected={false}
      tabIndex={active ? 0 : -1}
      data-path={key}
      ref={(element) => registerRef(key, element)}
      onClick={() => onAction(row)}
      onKeyDown={onKeyDown}
      className={ROW_BUTTON_CLASSES}
      style={{ paddingLeft: `${(row.level + 1) * INDENT_PX}px` }}
    >
      {`Show next ${Math.min(CHILD_LIMIT, remaining)} (${remaining} more)`}
    </div>
  );
};
