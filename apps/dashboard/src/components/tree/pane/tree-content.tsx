/** Flat visible rows for the loaded tree: empty states versus the
 * ARIA tree. Rows rebuild memoized from the model; a live catalog swaps
 * the whole array every 5 s, so the flat rows defer and never block
 * typing or scrolling. */

import type { TreeState } from "../../../hooks/tree/use-tree-state.js";
import type { buildFileTree } from "../../../model/files/tree/file-tree.js";
import type { FailedTool, TreeFilter } from "../../../model/files/tree/tree-visible.js";
import { TreeBody } from "./tree-body.js";
import { useVisibleRows } from "./tree-hooks.js";

interface TreeContentProps {
  readonly state: TreeState;
  readonly root: ReturnType<typeof buildFileTree>;
  readonly query: string;
  readonly folder?: string | undefined;
  readonly filter: TreeFilter;
  readonly failedTool?: FailedTool | null | undefined;
  readonly ossTools?: readonly string[] | undefined;
  readonly empty: boolean;
  readonly scanning: boolean;
  readonly selected: string | null;
  readonly plannedByFolder?: ReadonlyMap<string, number> | null | undefined;
  readonly selectedStreams?: readonly string[] | undefined;
  readonly onSelect: (path: string) => void;
}

/** Empty states versus the live tree. */
const EmptyTreeContent = () => (
  <p className="py-8 text-sm text-ink-2">
    No files yet. The tree fills in as the scan reads the repository.
  </p>
);

const EmptyFilter = () => <p className="py-8 text-sm text-ink-2">No files match this filter.</p>;

const useContentRows = (props: TreeContentProps) =>
  useVisibleRows({
    root: props.root,
    open: props.state.open,
    filter: props.filter,
    query: props.query,
    ...(props.folder === undefined ? {} : { folder: props.folder }),
    shown: props.state.shown,
    ...(props.failedTool === undefined ? {} : { failedTool: props.failedTool }),
    ...(props.ossTools === undefined ? {} : { ossTools: props.ossTools }),
  });

export const TreeContent = (props: TreeContentProps): React.JSX.Element => {
  const rows = useContentRows(props);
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
      plannedByFolder={props.plannedByFolder}
      selectedStreams={props.selectedStreams}
      ossTools={props.ossTools}
      onSelect={props.onSelect}
    />
  );
};
