/** Toolbar over the tree open-state and the effective filter.
 * Split from tree-ready.tsx for the lint function budget. */

import type { TreeState } from "../../hooks/use-tree-state.js";
import type { FailedTool, TreeFilter } from "../../model/tree-visible.js";
import { TreeToolbar } from "./tree-toolbar.js";

interface LoadedToolbarProps {
  readonly state: TreeState;
  readonly rawQuery: string;
  readonly onQueryChange: (query: string) => void;
  readonly filter: TreeFilter;
  readonly onFilterChange: (filter: TreeFilter) => void;
  readonly failedTool?: FailedTool | null;
  readonly onFailedToolChange?: (tool: FailedTool | null) => void;
}

export const LoadedToolbar = ({
  state,
  rawQuery,
  onQueryChange,
  filter,
  onFilterChange,
  failedTool,
  onFailedToolChange,
}: LoadedToolbarProps) => (
  <div className="mt-2">
    <TreeToolbar
      openCount={state.openCount}
      folderCount={state.folderCount}
      onCollapseAll={state.collapseAll}
      onRequestExpandAll={state.requestExpandAll}
      onExpandProblems={state.expandProblems}
      confirmExpand={state.confirmExpand}
      onConfirmExpandAll={state.confirmExpandAll}
      onCancelExpandAll={state.cancelExpandAll}
      filter={filter}
      onFilterChange={onFilterChange}
      {...(failedTool === undefined ? {} : { failedTool })}
      {...(onFailedToolChange === undefined ? {} : { onFailedToolChange })}
      query={rawQuery}
      onQueryChange={onQueryChange}
    />
  </div>
);
