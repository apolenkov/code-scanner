/** Synthetic show-next row for tree paging. */
import { CHILD_LIMIT, type VisibleRow } from "../../../model/tools-summary/tree-visible.js";
import { rowKey } from "../tool-chips/tree-keys.js";

const ROW_BUTTON_CLASSES =
  "cursor-pointer rounded-[2px] py-0.5 font-mono text-xs text-ink-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";

/** One indent step in px; rows indent per tree level. */
const INDENT_PX = 16;

interface MoreRowProps {
  readonly row: VisibleRow;
  readonly active: boolean;
  readonly onAction: (row: VisibleRow) => void;
  readonly onKeyDown: (event: React.KeyboardEvent) => void;
}

export const MoreRow = (props: MoreRowProps): React.JSX.Element => {
  const { row, active, onAction, onKeyDown } = props;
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
      onClick={() => {
        onAction(row);
      }}
      onKeyDown={onKeyDown}
      className={ROW_BUTTON_CLASSES}
      style={{ paddingLeft: `${String((row.level + 1) * INDENT_PX)}px` }}
    >
      {`Show next ${String(Math.min(CHILD_LIMIT, remaining))} (${String(remaining)} more)`}
    </div>
  );
};
