/** The ARIA tree itself: flat rows, keyboard, roving tabindex. */

import type { TreeState } from "../../hooks/use-tree-state.js";
import type { VisibleRow } from "../../model/tree-visible.js";
import { useBodyWiring } from "./tree-hooks.js";
import { rowKey } from "./tree-keys.js";
import { TreeRow } from "./tree-row.js";

interface TreeBodyProps {
  readonly state: TreeState;
  readonly rows: readonly VisibleRow[];
  readonly query: string;
  readonly scanning: boolean;
  readonly selected: string | null;
  readonly plannedByFolder?: ReadonlyMap<string, number> | null;
  readonly selectedStreams?: readonly string[];
  readonly ossTools?: readonly string[];
  readonly onSelect: (path: string) => void;
}

interface BodyRowsProps {
  readonly rows: readonly VisibleRow[];
  readonly open: ReadonlySet<string>;
  readonly query: string;
  readonly scanning: boolean;
  readonly selected: string | null;
  readonly activeKey: string | null;
  readonly plannedByFolder?: ReadonlyMap<string, number> | null;
  readonly selectedStreams?: readonly string[];
  readonly ossTools?: readonly string[];
  readonly onAction: (row: VisibleRow) => void;
  readonly onToggle: (path: string) => void;
  readonly onKeyDown: (event: React.KeyboardEvent) => void;
  readonly registerRef: (key: string, element: HTMLDivElement | null) => void;
}

/** One treeitem row with its expansion and focus state. */
const BodyRow = ({
  row,
  shared,
}: {
  readonly row: VisibleRow;
  readonly shared: BodyRowsProps;
}) => (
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
    {...(shared.ossTools === undefined ? {} : { ossTools: shared.ossTools })}
    onAction={shared.onAction}
    onToggle={shared.onToggle}
    onKeyDown={shared.onKeyDown}
    registerRef={shared.registerRef}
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

/** Spreadable planned prop: absent without a usable plan. */
const withPlanned = (
  plannedByFolder: ReadonlyMap<string, number> | null | undefined,
): { readonly plannedByFolder?: ReadonlyMap<string, number> } =>
  plannedByFolder === undefined || plannedByFolder === null
    ? {}
    : { plannedByFolder };

/** Focusable tree container; focus itself lives on the rows. Key
 * handling sits on the rows too — a container listener would dispatch
 * every key twice through bubbling. */
const TreeFrame = ({
  onTreeFocus,
  children,
}: {
  readonly onTreeFocus: (event: React.FocusEvent) => void;
  readonly children: React.ReactNode;
}) => (
  <div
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
export const TreeBody = ({
  state,
  rows,
  query,
  scanning,
  selected,
  plannedByFolder,
  selectedStreams,
  ossTools,
  onSelect,
}: TreeBodyProps) => {
  const { activeKey, registerRef, onAction, onTreeFocus, onKeyDown } =
    useBodyWiring(state, rows, selected, onSelect);
  return (
    <TreeFrame onTreeFocus={onTreeFocus}>
      <BodyRows
        rows={rows}
        open={state.open}
        query={query}
        scanning={scanning}
        selected={selected}
        activeKey={activeKey}
        {...withPlanned(plannedByFolder)}
        {...(selectedStreams === undefined ? {} : { selectedStreams })}
        {...(ossTools === undefined ? {} : { ossTools })}
        onAction={onAction}
        onToggle={state.toggle}
        onKeyDown={onKeyDown}
        registerRef={registerRef}
      />
    </TreeFrame>
  );
};
