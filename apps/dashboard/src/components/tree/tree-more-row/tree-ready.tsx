/** Loaded tree body: toolbar plus content over a ready model. Split from
 * tree-pane.tsx to stay in lint budget. */

import type { TreeState } from "../../../hooks/use-slot-queue/use-tree-state.js";
import { buildFileTree } from "../../../model/file-adapter/file-tree.js";
import type { FailedTool, TreeFilter } from "../../../model/tools-summary/tree-visible.js";
import { TreeContent } from "../tool-chips/tree-content.js";
import { usePaneFilters, useReadyExtras } from "../tool-chips/tree-hooks.js";
import { TreeLegend } from "../tool-chips/tree-legend.js";
import { LoadedToolbar } from "../tool-chips/tree-loaded-toolbar.js";
import { PaneShell } from "./tree-shell.js";

interface LoadedPaneProps {
  readonly state: TreeState;
  readonly root: ReturnType<typeof buildFileTree>;
  readonly query: string;
  readonly rawQuery: string;
  readonly onQueryChange: (query: string) => void;
  readonly filter: TreeFilter;
  readonly onFilterChange: (filter: TreeFilter) => void;
  readonly failedTool: FailedTool | null | undefined;
  readonly onFailedToolChange: ((tool: FailedTool | null) => void) | undefined;
  readonly empty: boolean;
  readonly scanning: boolean;
  readonly selected: string | null;
  readonly plannedByFolder: ReadonlyMap<string, number> | null | undefined;
  readonly selectedStreams: readonly string[] | undefined;
  readonly ossTools: readonly string[] | undefined;
  readonly truncated: boolean | undefined;
  readonly onSelect: (path: string) => void;
}

/** Row-cap notice: percent is off, the tree shows what it has. */
const LimitNote = ({ truncated }: { readonly truncated?: boolean }) =>
  truncated === true ? (
    <p className="py-1 font-mono text-xs text-ink-2">tree limited to 20 000 files</p>
  ) : null;

/** Legend plus toolbar above the loaded tree. */
const PaneTop = (props: LoadedPaneProps) => (
  <>
    <TreeLegend />
    <LoadedToolbar
      state={props.state}
      rawQuery={props.rawQuery}
      onQueryChange={props.onQueryChange}
      filter={props.filter}
      onFilterChange={props.onFilterChange}
      failedTool={props.failedTool}
      onFailedToolChange={props.onFailedToolChange}
    />
  </>
);

/** Toolbar plus content for the loaded tree. */
const LoadedPane = (props: LoadedPaneProps) => (
  <PaneShell>
    <PaneTop {...props} />
    {props.truncated === true ? <LimitNote truncated /> : null}
    <TreeContent {...props} />
  </PaneShell>
);

interface ReadyPaneProps {
  readonly root: ReturnType<typeof buildFileTree>;
  readonly state: TreeState;
  readonly files: readonly {
    readonly path: string;
    readonly verdict: string;
  }[];
  readonly scanning: boolean;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly selected: string | null;
  readonly onSelect: (path: string) => void;
  readonly filter: TreeFilter | undefined;
  readonly onFilterChange: ((filter: TreeFilter) => void) | undefined;
  readonly failedTool: FailedTool | null | undefined;
  readonly onFailedToolChange: ((tool: FailedTool | null) => void) | undefined;
  readonly plannedPaths: readonly string[] | undefined;
  readonly plannedTruncated: boolean | undefined;
  readonly selectedStreams: readonly string[] | undefined;
  readonly ossTools: readonly string[] | undefined;
  readonly truncated: boolean | undefined;
}

/** Model-backed pane once loading and error are ruled out. */
export const ReadyPane = (props: ReadyPaneProps): React.JSX.Element => {
  const filters = usePaneFilters({
    controlledFilter: props.filter,
    controlledOnFilterChange: props.onFilterChange,
    controlledFailedTool: props.failedTool,
    controlledOnFailedToolChange: props.onFailedToolChange,
    state: props.state,
  });
  const { deferredQuery, ...rest } = useReadyExtras(props);
  return (
    <LoadedPane
      state={props.state}
      root={props.root}
      query={deferredQuery}
      rawQuery={props.query}
      onQueryChange={props.onQueryChange}
      selected={props.selected}
      onSelect={props.onSelect}
      scanning={props.scanning}
      empty={props.files.length === 0}
      {...filters}
      failedTool={props.failedTool}
      onFailedToolChange={props.onFailedToolChange}
      {...rest}
    />
  );
};
