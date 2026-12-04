/** Flat visible rows for the loaded tree: empty states versus the
 * ARIA tree. Rows rebuild memoized from the model; a live catalog swaps
 * the whole array every 5 s, so the flat rows defer and never block
 * typing or scrolling. */

import type { TreeState } from "../../hooks/use-tree-state.js";
import { buildFileTree } from "../../model/file-tree.js";
import type { FailedTool, TreeFilter } from "../../model/tree-visible.js";
import { TreeBody } from "./tree-body.js";
import { useVisibleRows } from "./tree-hooks.js";

interface TreeContentProps {
  readonly state: TreeState;
  readonly root: ReturnType<typeof buildFileTree>;
  readonly query: string;
  readonly filter: TreeFilter;
  readonly failedTool?: FailedTool | null;
  readonly ossTools?: readonly string[];
  readonly empty: boolean;
  readonly scanning: boolean;
  readonly selected: string | null;
  readonly plannedByFolder?: ReadonlyMap<string, number> | null;
  readonly selectedStreams?: readonly string[];
  readonly onSelect: (path: string) => void;
}

/** Empty states versus the live tree. */
const EmptyTreeContent = () => (
  <p className="py-8 text-sm text-ink-2">
    No files yet. The tree fills in as the scan reads the repository.
  </p>
);

const EmptyFilter = () => (
  <p className="py-8 text-sm text-ink-2">No files match this filter.</p>
);

const bodyExtrasOf = (props: TreeContentProps) => ({
  ...(props.plannedByFolder === undefined || props.plannedByFolder === null
    ? {}
    : { plannedByFolder: props.plannedByFolder }),
  ...(props.selectedStreams === undefined
    ? {}
    : { selectedStreams: props.selectedStreams }),
  ...(props.ossTools === undefined ? {} : { ossTools: props.ossTools }),
});

export const TreeContent = (props: TreeContentProps) => {
  const rows = useVisibleRows(
    props.root,
    props.state.open,
    props.filter,
    props.query,
    props.state.shown,
    props.failedTool,
    props.ossTools,
  );
  if (props.empty) {
    return <EmptyTreeContent />;
  }
  if (rows.length === 0) {
    return <EmptyFilter />;
  }
  return (
    <TreeBody
      state={props.state}
      rows={rows}
      query={props.query}
      scanning={props.scanning}
      selected={props.selected}
      {...bodyExtrasOf(props)}
      onSelect={props.onSelect}
    />
  );
};
