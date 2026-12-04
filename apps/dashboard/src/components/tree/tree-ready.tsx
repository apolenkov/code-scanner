/** Loaded tree body: toolbar plus content over a ready model. Split from
 * tree-pane.tsx to stay in lint budget. */

import type { TreeState } from "../../hooks/use-tree-state.js";
import { buildFileTree } from "../../model/file-tree.js";
import type { FailedTool, TreeFilter } from "../../model/tree-visible.js";
import { TreeContent } from "./tree-content.js";
import { usePaneFilters, useReadyExtras } from "./tree-hooks.js";
import { TreeLegend } from "./tree-legend.js";
import { LoadedToolbar } from "./tree-loaded-toolbar.js";
import { PaneShell } from "./tree-shell.js";

interface LoadedPaneProps {
  readonly state: TreeState;
  readonly root: ReturnType<typeof buildFileTree>;
  readonly query: string;
  readonly rawQuery: string;
  readonly onQueryChange: (query: string) => void;
  readonly filter: TreeFilter;
  readonly onFilterChange: (filter: TreeFilter) => void;
  readonly failedTool?: FailedTool | null;
  readonly onFailedToolChange?: (tool: FailedTool | null) => void;
  readonly empty: boolean;
  readonly scanning: boolean;
  readonly selected: string | null;
  readonly plannedByFolder?: ReadonlyMap<string, number> | null;
  readonly selectedStreams?: readonly string[];
  readonly ossTools?: readonly string[];
  readonly truncated?: boolean;
  readonly onSelect: (path: string) => void;
}

/** Row-cap notice: percent is off, the tree shows what it has. */
const LimitNote = ({ truncated }: { readonly truncated?: boolean }) =>
  truncated === true ? (
    <p className="py-1 font-mono text-xs text-ink-2">
      tree limited to 20 000 files
    </p>
  ) : null;

/** Legend plus toolbar above the loaded tree. */
const PaneTop = ({
  state,
  rawQuery,
  onQueryChange,
  filter,
  onFilterChange,
  failedTool,
  onFailedToolChange,
}: Pick<
  LoadedPaneProps,
  | "state"
  | "rawQuery"
  | "onQueryChange"
  | "filter"
  | "onFilterChange"
  | "failedTool"
  | "onFailedToolChange"
>) => (
  <>
    <TreeLegend />
    <LoadedToolbar
      state={state}
      rawQuery={rawQuery}
      onQueryChange={onQueryChange}
      filter={filter}
      onFilterChange={onFilterChange}
      {...(failedTool === undefined ? {} : { failedTool })}
      {...(onFailedToolChange === undefined ? {} : { onFailedToolChange })}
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
  readonly failedTool?: FailedTool | null;
  readonly onFailedToolChange?: (tool: FailedTool | null) => void;
  readonly plannedPaths?: readonly string[];
  readonly plannedTruncated?: boolean;
  readonly selectedStreams?: readonly string[];
  readonly ossTools?: readonly string[];
  readonly truncated?: boolean;
}

/** Model-backed pane once loading and error are ruled out. */
export const ReadyPane = (props: ReadyPaneProps) => {
  const filters = usePaneFilters(
    props.filter,
    props.onFilterChange,
    props.failedTool,
    props.onFailedToolChange,
    props.state,
  );
  const extras = useReadyExtras(
    props.query,
    props.plannedPaths,
    props.plannedTruncated,
    props.selectedStreams,
    props.truncated,
    props.ossTools,
  );
  const { deferredQuery, ...rest } = extras;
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
      {...rest}
    />
  );
};
