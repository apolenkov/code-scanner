/** Tree + inspector master–detail: side by side on wide screens, the
 * inspector as a dialog below 1024 px. */

import { displayPath } from "@codescan/viewer";
import { useCallback } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { ApiScanDetail } from "../../api/types.js";
import { InspectorPane } from "../../components/inspector/file/inspector-pane.js";
import { useTreeModel } from "../../components/tree/pane/tree-hooks.js";
import { TreePane } from "../../components/tree/pane/tree-pane.js";
import { useInspectorFocus } from "../../hooks/catalog/use-inspector-focus.js";
import { useResource } from "../../hooks/common/use-resource.js";
import type { NavMode } from "../../hooks/common/use-url-state.js";
import type { ScanDetail } from "../../hooks/scan-detail/use-scan-detail.js";
import type { TreeFilter } from "../../model/files/tree/tree-visible.js";
import type { UrlState } from "../../model/url-state.js";

interface MasterDetailProps {
  readonly api: DashboardApi;
  readonly scan: ApiScanDetail;
  readonly detail: ScanDetail;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly treeFilter: TreeFilter;
  readonly onTreeFilterChange: (filter: TreeFilter) => void;
  readonly onCopied: (message: string) => void;
}

type TreeBlockProps = Omit<MasterDetailProps, "onCopied" | "api"> & {
  readonly model: ReturnType<typeof useTreeModel>;
};

const treeSearchProps = ({ url, setUrl }: Pick<TreeBlockProps, "url" | "setUrl">) => ({
  query: url.tq ?? "",
  folder: url.treeFolder ?? undefined,
  onQueryChange: (tq: string): void => {
    setUrl(
      {
        tq: tq === "" ? null : tq,
        ...(url.treeFolder === undefined || url.treeFolder === null ? {} : { treeFolder: null }),
      },
      "replace",
    );
  },
});

const TreeBlock = (props: TreeBlockProps) => {
  const focus = useInspectorFocus();
  return (
    <TreePane
      scanId={props.scan.id}
      model={props.model}
      loading={props.detail.catalogResource.loading}
      error={props.detail.catalogResource.error ?? props.detail.catalogError ?? undefined}
      files={props.detail.catalogResource.data?.fileRows ?? []}
      findings={props.detail.catalogResource.data?.findings ?? []}
      scanning={props.detail.showLive}
      {...treeSearchProps(props)}
      selected={props.url.file}
      onSelect={(path) => {
        focus?.cancel();
        props.setUrl({ file: path }, "push");
      }}
      filter={props.treeFilter}
      onFilterChange={props.onTreeFilterChange}
      selectedStreams={props.scan.request?.streams ?? props.scan.streams}
      {...ossToolsOf(props.scan)}
      onRetry={props.detail.catalogResource.reload}
      {...(props.detail.plannedPaths === undefined
        ? {}
        : { plannedPaths: props.detail.plannedPaths })}
      {...(props.detail.plannedTruncated ? { plannedTruncated: true } : {})}
      {...(props.detail.catalogResource.data?.truncated === true ? { truncated: true } : {})}
    />
  );
};

/** Health-gated context wiring: hidden until health confirms context. */
const useInspectorContext = (api: DashboardApi, scan: ApiScanDetail) => {
  const loadHealth = useCallback(() => api.health(), [api]);
  const health = useResource(loadHealth);
  return {
    api,
    scanId: scan.id,
    contextAvailable: health.data?.context === true,
    headSha: scan.head ?? "unknown",
  };
};

const ossToolsOf = (scan: ApiScanDetail): { readonly ossTools?: readonly string[] } =>
  scan.request?.ossTools === undefined ? {} : { ossTools: scan.request.ossTools };

type InspectorBlockProps = Pick<
  MasterDetailProps,
  "api" | "scan" | "detail" | "url" | "setUrl" | "onTreeFilterChange" | "onCopied"
> & {
  readonly root: ReturnType<typeof useTreeModel>["root"];
};

const InspectorBlock = (props: InspectorBlockProps) => {
  const context = useInspectorContext(props.api, props.scan);
  const focus = useInspectorFocus();
  return (
    <InspectorPane
      selected={props.url.file}
      root={props.root}
      selectedStreams={props.scan.request?.streams ?? props.scan.streams}
      {...ossToolsOf(props.scan)}
      rows={props.detail.catalogResource.data?.fileRows ?? []}
      findings={props.detail.catalogResource.data?.findings ?? []}
      onClose={() => {
        focus?.closing();
        props.setUrl({ file: null }, "replace");
      }}
      onCopied={props.onCopied}
      onExpandProblems={(path) => {
        props.onTreeFilterChange("problems");
        props.setUrl({ tq: displayPath(path), treeFolder: path }, "replace");
      }}
      {...context}
    />
  );
};

export const MasterDetail = (props: MasterDetailProps): React.JSX.Element => {
  // One tree model for both panes: the catalog tick rebuilds it once.
  const model = useTreeModel(
    props.scan.id,
    props.detail.catalogResource.data?.fileRows ?? [],
    props.detail.catalogResource.data?.findings ?? [],
  );
  return (
    <div className="lg:grid lg:grid-cols-[minmax(320px,2fr)_3fr] lg:gap-4">
      <TreeBlock {...props} model={model} />
      <InspectorBlock {...props} root={model.root} />
    </div>
  );
};
