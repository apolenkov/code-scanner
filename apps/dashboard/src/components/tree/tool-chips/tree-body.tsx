/** The ARIA tree itself: flat rows, keyboard, roving tabindex. */

import type { TreeState } from "../../../hooks/use-slot-queue/use-tree-state.js";
import type { VisibleRow } from "../../../model/tools-summary/tree-visible.js";
import { TreeRow } from "../tree-more-row/tree-row.js";
import { useBodyWiring } from "../tree-more-row/tree-wiring.js";
import { rowKey } from "./tree-keys.js";

interface TreeBodyProps {
  readonly state: TreeState;
  readonly rows: readonly VisibleRow[];
  readonly query: string;
  readonly scanning: boolean;
  readonly selected: string | null;
  readonly plannedByFolder: ReadonlyMap<string, number> | null | undefined;
  readonly selectedStreams: readonly string[] | undefined;
  readonly ossTools: readonly string[] | undefined;
  readonly onSelect: (path: string) => void;
}

interface BodyRowsProps {
  readonly rows: readonly VisibleRow[];
  readonly open: ReadonlySet<string>;
  readonly query: string;
  readonly scanning: boolean;
  readonly selected: string | null;
  readonly activeKey: string | null;
  readonly plannedByFolder: ReadonlyMap<string, number> | null | undefined;
  readonly selectedStreams: readonly string[] | undefined;
  readonly ossTools: readonly string[] | undefined;
  readonly onAction: (row: VisibleRow) => void;
  readonly onToggle: (path: string) => void;
  readonly onKeyDown: (event: React.KeyboardEvent) => void;
}

/** One treeitem row with its expansion and focus state. */
const BodyRow = ({ row, shared }: { readonly row: VisibleRow; readonly shared: BodyRowsProps }) => (
  <TreeRow
    key={rowKey(row)}
    row={row}
    query={shared.query}
    scanning={shared.scanning}
    expanded={shared.query !== "" || shared.open.has(row.node.path)}
    selected={shared.selected === row.node.path}
    active={rowKey(row) === shared.activeKey}
    plannedByFolder={shared.plannedByFolder ?? null}
    selectedStreams={shared.selectedStreams ?? []}
    ossTools={shared.ossTools}
    onAction={shared.onAction}
    onToggle={shared.onToggle}
    onKeyDown={shared.onKeyDown}
  />
);

/** Flat row list; one treeitem per visible row. */
const BodyRows = (props: BodyRowsProps) => (
  <>
    {props.rows.map((row) => (
      <BodyRow key={rowKey(row)} row={row} shared={props} />
    ))}
  </>
);

/** Focusable tree container; focus itself lives on the rows. Key
 * handling sits on the rows too — a container listener would dispatch
 * every key twice through bubbling. */
const TreeFrame = ({
  onTreeFocus,
  frameRef,
  children,
}: {
  readonly onTreeFocus: (event: React.FocusEvent) => void;
  readonly frameRef: React.RefObject<HTMLDivElement | null>;
  readonly children: React.ReactNode;
}) => (
  <div
    ref={frameRef}
    role="tree"
    aria-label="File tree"
    tabIndex={-1}
    onFocus={onTreeFocus}
    className="py-2 focus-visible:outline-none"
  >
    {children}
  </div>
);

/** The ARIA tree itself: flat rows, keyboard, roving tabindex. */
export const TreeBody = (props: TreeBodyProps): React.JSX.Element => {
  const { state, rows, selected } = props;
  const { activeKey, treeRef, onAction, onTreeFocus, onKeyDown } = useBodyWiring({
    state,
    rows,
    selected,
    onSelect: props.onSelect,
  });
  return (
    <TreeFrame onTreeFocus={onTreeFocus} frameRef={treeRef}>
      <BodyRows
        rows={rows}
        open={state.open}
        query={props.query}
        scanning={props.scanning}
        selected={selected}
        activeKey={activeKey}
        plannedByFolder={props.plannedByFolder}
        selectedStreams={props.selectedStreams}
        ossTools={props.ossTools}
        onAction={onAction}
        onToggle={state.toggle}
        onKeyDown={onKeyDown}
      />
    </TreeFrame>
  );
};
