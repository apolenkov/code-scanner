/** Loaded tree body: toolbar plus content over a ready model. Split from
 * tree-pane.tsx to stay in lint budget. */

import type { TreeState } from "../../../hooks/tree/use-tree-state.js";
import type { buildFileTree } from "../../../model/files/tree/file-tree.js";
import type { FailedTool, TreeFilter } from "../../../model/files/tree/tree-visible.js";
import { TreeLegend } from "../rows/tree-legend.js";
import { LoadedToolbar } from "./toolbar/tree-loaded-toolbar.js";
import { TreeContent } from "./tree-content.js";
import { usePaneFilters, useReadyExtras } from "./tree-hooks.js";
import { PaneShell } from "./tree-shell.js";

interface LoadedPaneProps {
  readonly state: TreeState;
  readonly root: ReturnType<typeof buildFileTree>;
  readonly query: string;
  readonly folder: string | undefined;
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
  readonly folder: string | undefined;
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
      folder={props.folder}
      rawQuery={props.query}
      onQueryChange={props.onQueryChange}
      selected={props.selected}
      onSelect={props.onSelect}
      scanning={props.scanning}
      empty={props.files.length === 0}
      {...filters}
      {...rest}
    />
  );
};
