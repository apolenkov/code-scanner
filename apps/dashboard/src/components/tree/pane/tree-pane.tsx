/** File-tree pane: toolbar plus a flat ARIA tree with roving
 * tabindex. Rows rebuild memoized from catalog rows; the query filters
 * through a deferred value so typing never blocks the list. */

import type { TreeState } from "../../../hooks/tree/use-tree-state.js";
import type { buildFileTree } from "../../../model/files/tree/file-tree.js";
import type { FailedTool, TreeFilter } from "../../../model/files/tree/tree-visible.js";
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
  readonly folder?: string | undefined;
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

type PaneRootProps = Omit<TreePaneProps, "scanId" | "findings" | "model"> & {
  readonly root: ReturnType<typeof buildFileTree>;
  readonly state: TreeState;
};

export const TreePane = (props: TreePaneProps): React.JSX.Element => {
  const { model, scanId, findings, ...rest } = props;
  if (model !== undefined) {
    return <PaneBody {...rest} root={model.root} state={model.state} />;
  }
  return <OwnedPane {...rest} scanId={scanId} findings={findings} />;
};

const OwnedPane = ({ scanId, files, findings, ...rest }: TreePaneProps) => {
  const { root, state } = useTreeModel(scanId, files, findings);
  return <PaneBody {...rest} files={files} root={root} state={state} />;
};

const PaneBody = (props: PaneRootProps) => {
  if (props.loading) {
    return (
      <PaneShell>
        <p className="py-8 text-sm text-ink-2">loading catalog…</p>
      </PaneShell>
    );
  }
  if (props.error !== undefined) {
    return (
      <PaneShell>
        <PaneError error={props.error} onRetry={props.onRetry} />
      </PaneShell>
    );
  }
  return <ContentPane {...props} />;
};

const ContentPane = (props: PaneRootProps) => (
  <ReadyPane
    root={props.root}
    state={props.state}
    files={props.files}
    scanning={props.scanning}
    query={props.query}
    folder={props.folder}
    onQueryChange={props.onQueryChange}
    selected={props.selected}
    onSelect={props.onSelect}
    filter={props.filter}
    onFilterChange={props.onFilterChange}
    failedTool={props.failedTool}
    onFailedToolChange={props.onFailedToolChange}
    plannedPaths={props.plannedPaths}
    plannedTruncated={props.plannedTruncated}
    selectedStreams={props.selectedStreams}
    ossTools={props.ossTools}
    truncated={props.truncated}
  />
);
