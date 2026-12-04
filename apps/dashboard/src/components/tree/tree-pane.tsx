/** File-tree pane: toolbar plus a flat ARIA tree with roving
 * tabindex. Rows rebuild memoized from catalog rows; the query filters
 * through a deferred value so typing never blocks the list. */

import type { TreeState } from "../../hooks/use-tree-state.js";
import { buildFileTree } from "../../model/file-tree.js";
import type { FailedTool, TreeFilter } from "../../model/tree-visible.js";
import { useTreeModel } from "./tree-hooks.js";
import { ReadyPane } from "./tree-ready.js";
import { PaneError, PaneShell } from "./tree-shell.js";

interface TreePaneProps {
  readonly scanId: string;
  /** Shared tree model from the master–detail shell: one `buildFileTree`
   * serves the tree and the inspector instead of two per catalog tick. */
  readonly model?: ReturnType<typeof useTreeModel> | undefined;
  readonly loading: boolean;
  readonly error: Error | undefined;
  readonly files: readonly {
    readonly path: string;
    readonly verdict: string;
  }[];
  readonly findings: readonly {
    readonly paths: readonly string[];
    readonly severity: string;
  }[];
  readonly scanning: boolean;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly selected: string | null;
  readonly onSelect: (path: string) => void;
  readonly filter?: TreeFilter;
  readonly onFilterChange?: (filter: TreeFilter) => void;
  readonly onRetry?: () => void;
  /** Planned scope for per-folder percent; ignored when truncated. */
  readonly plannedPaths?: readonly string[];
  readonly plannedTruncated?: boolean;
  /** Streams selected for the scan, for the per-file tool chips. */
  readonly selectedStreams?: readonly string[];
  /** Oss subtools selected for the scan; absent means the full set. */
  readonly ossTools?: readonly string[];
  readonly failedTool?: FailedTool | null;
  readonly onFailedToolChange?: (tool: FailedTool | null) => void;
  /** Catalog hit the row cap: percent is off, the limit is shown. */
  readonly truncated?: boolean;
}

export const TreePane = (props: TreePaneProps) => {
  const { model, scanId, findings, ...rest } = props;
  if (model !== undefined) {
    return <PaneBody {...rest} root={model.root} state={model.state} />;
  }
  return (
    <OwnedPane {...rest} model={model} scanId={scanId} findings={findings} />
  );
};

const OwnedPane = ({
  model: _model,
  scanId,
  files,
  findings,
  ...rest
}: TreePaneProps) => {
  const { root, state } = useTreeModel(scanId, files, findings);
  return <PaneBody {...rest} files={files} root={root} state={state} />;
};

const PaneBody = ({
  root,
  state,
  ...props
}: Omit<TreePaneProps, "scanId" | "findings" | "model"> & {
  readonly root: ReturnType<typeof buildFileTree>;
  readonly state: TreeState;
}) => {
  const { loading, error } = props;
  if (loading) {
    return (
      <PaneShell>
        <p className="py-8 text-sm text-ink-2">loading catalog…</p>
      </PaneShell>
    );
  }
  if (error !== undefined) {
    return (
      <PaneShell>
        <PaneError error={error} onRetry={props.onRetry} />
      </PaneShell>
    );
  }
  return <ContentPane root={root} state={state} {...props} />;
};

const ContentPane = ({
  root,
  state,
  ...props
}: Omit<TreePaneProps, "scanId" | "findings" | "model"> & {
  readonly root: ReturnType<typeof buildFileTree>;
  readonly state: TreeState;
}) => {
  const { files } = props;
  return (
    <ReadyPane
      root={root}
      state={state}
      files={files}
      scanning={props.scanning}
      query={props.query}
      onQueryChange={props.onQueryChange}
      selected={props.selected}
      onSelect={props.onSelect}
      filter={props.filter}
      onFilterChange={props.onFilterChange}
      {...(props.plannedPaths === undefined
        ? {}
        : { plannedPaths: props.plannedPaths })}
      {...(props.plannedTruncated === true ? { plannedTruncated: true } : {})}
      {...(props.selectedStreams === undefined
        ? {}
        : { selectedStreams: props.selectedStreams })}
      {...(props.ossTools === undefined ? {} : { ossTools: props.ossTools })}
      {...(props.failedTool === undefined
        ? {}
        : { failedTool: props.failedTool })}
      {...(props.onFailedToolChange === undefined
        ? {}
        : { onFailedToolChange: props.onFailedToolChange })}
      {...(props.truncated === true ? { truncated: true } : {})}
    />
  );
};
