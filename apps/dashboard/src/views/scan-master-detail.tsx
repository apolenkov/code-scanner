/** Tree + inspector master–detail: side by side on wide screens, the
 * inspector as a dialog below 1024 px. */

import { useCallback } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { ApiScanDetail } from "../api/types.js";
import { InspectorPane } from "../components/inspector/inspector-pane.js";
import { useTreeModel } from "../components/tree/tree-hooks.js";
import { TreePane } from "../components/tree/tree-pane.js";
import { useResource } from "../hooks/use-resource.js";
import type { ScanDetail } from "../hooks/use-scan-detail.js";
import type { NavMode } from "../hooks/use-url-state.js";
import type { TreeFilter } from "../model/tree-visible.js";
import type { UrlState } from "../model/url-state.js";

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

const TreeBlock = ({
  scan,
  detail,
  url,
  setUrl,
  treeFilter,
  onTreeFilterChange,
  model,
}: Omit<MasterDetailProps, "onCopied" | "api"> & {
  readonly model: ReturnType<typeof useTreeModel>;
}) => (
  <TreePane
    scanId={scan.id}
    model={model}
    loading={detail.catalogResource.loading}
    error={detail.catalogResource.error ?? detail.catalogError ?? undefined}
    files={detail.catalogResource.data?.fileRows ?? []}
    findings={detail.catalogResource.data?.findings ?? []}
    scanning={detail.showLive}
    query={url.tq ?? ""}
    onQueryChange={(tq) => setUrl({ tq: tq === "" ? null : tq }, "replace")}
    selected={url.file}
    onSelect={(path) => setUrl({ file: path }, "push")}
    filter={treeFilter}
    onFilterChange={onTreeFilterChange}
    selectedStreams={scan.request?.streams ?? scan.streams}
    {...ossToolsOf(scan)}
    onRetry={detail.catalogResource.reload}
    {...(detail.plannedPaths === undefined
      ? {}
      : { plannedPaths: detail.plannedPaths })}
    {...(detail.plannedTruncated ? { plannedTruncated: true } : {})}
    {...(detail.catalogResource.data?.truncated === true
      ? { truncated: true }
      : {})}
  />
);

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

const ossToolsOf = (
  scan: ApiScanDetail,
): { readonly ossTools?: readonly string[] } =>
  scan.request?.ossTools === undefined
    ? {}
    : { ossTools: scan.request.ossTools };

const InspectorBlock = ({
  api,
  scan,
  detail,
  url,
  setUrl,
  onTreeFilterChange,
  onCopied,
  root,
}: Pick<
  MasterDetailProps,
  | "api"
  | "scan"
  | "detail"
  | "url"
  | "setUrl"
  | "onTreeFilterChange"
  | "onCopied"
> & {
  readonly root: ReturnType<typeof useTreeModel>["root"];
}) => {
  const context = useInspectorContext(api, scan);
  return (
    <InspectorPane
      selected={url.file}
      root={root}
      selectedStreams={scan.request?.streams ?? scan.streams}
      {...ossToolsOf(scan)}
      rows={detail.catalogResource.data?.fileRows ?? []}
      findings={detail.catalogResource.data?.findings ?? []}
      onClose={() => setUrl({ file: null }, "replace")}
      onCopied={onCopied}
      onExpandProblems={(path) => {
        onTreeFilterChange("problems");
        setUrl({ tq: path }, "replace");
      }}
      {...context}
    />
  );
};

export const MasterDetail = ({
  api,
  scan,
  detail,
  url,
  setUrl,
  treeFilter,
  onTreeFilterChange,
  onCopied,
}: MasterDetailProps) => {
  // One tree model for both panes: the catalog tick rebuilds it once.
  const model = useTreeModel(
    scan.id,
    detail.catalogResource.data?.fileRows ?? [],
    detail.catalogResource.data?.findings ?? [],
  );
  return (
    <div className="lg:grid lg:grid-cols-[minmax(320px,2fr)_3fr] lg:gap-4">
      <TreeBlock
        scan={scan}
        detail={detail}
        url={url}
        setUrl={setUrl}
        treeFilter={treeFilter}
        onTreeFilterChange={onTreeFilterChange}
        model={model}
      />
      <InspectorBlock
        api={api}
        scan={scan}
        detail={detail}
        url={url}
        setUrl={setUrl}
        onTreeFilterChange={onTreeFilterChange}
        onCopied={onCopied}
        root={model.root}
      />
    </div>
  );
};
