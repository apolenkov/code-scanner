/** Body of the scan-detail view: header, live area, master–detail and
 * tail. Split from scan-detail-view.tsx for the lint file budget. */

import { useState } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { ApiFileRow, ApiScanDetail } from "../../api/types.js";
import { CatalogDetails } from "../../components/catalog/catalog-details.js";
import { CachePermissionsNotice } from "../../components/scan-problems/cache-permissions-notice.js";
import { ProblemSpots } from "../../components/scan-problems/problem-spots.js";
import { InspectorFocusScope } from "../../hooks/catalog/use-inspector-focus.js";
import type { NavMode } from "../../hooks/common/use-url-state.js";
import type { ScanDetail } from "../../hooks/scan-detail/use-scan-detail.js";
import type { OpenStream } from "../../hooks/scan-detail/use-scan-progress.js";
import { groupSpots } from "../../model/errors/spot-groups.js";
import type { TreeFilter } from "../../model/files/tree/tree-visible.js";
import type { UrlState } from "../../model/url-state.js";
import {
  AddStreamLayer,
  CatalogSection,
  DetailHeader,
  ExportNotices,
  LiveSection,
  StreamOptionsError,
} from "./scan-detail-sections.js";
import { MasterDetail } from "./scan-master-detail.js";

const CatalogBlock = ({
  scan,
  detail,
  url,
  setUrl,
}: {
  readonly scan: ApiScanDetail;
  readonly detail: ScanDetail;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => (
  <CatalogDetails url={url}>
    <CatalogSection
      loading={detail.catalogResource.loading}
      error={detail.catalogResource.error ?? detail.catalogError}
      catalog={detail.catalogResource.data}
      files={detail.files}
      coverage={scan.coverage}
      selectedStreams={scan.streams}
      piCoverage={scan.piCoverage}
      piProvenance={scan.piProvenance}
      reveal={scan.reveal}
      url={url}
      setUrl={setUrl}
    />
  </CatalogDetails>
);

interface CatalogSectionProps {
  readonly api: DashboardApi;
  readonly scan: ApiScanDetail;
  readonly detail: ScanDetail;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly treeFilter: TreeFilter;
  readonly onTreeFilterChange: (filter: TreeFilter) => void;
  readonly onCopied: (message: string) => void;
}

/** Tree plus findings catalog under the live area. */
const DetailMaster = (props: CatalogSectionProps) => (
  <MasterDetail
    api={props.api}
    scan={props.scan}
    detail={props.detail}
    url={props.url}
    setUrl={props.setUrl}
    treeFilter={props.treeFilter}
    onTreeFilterChange={props.onTreeFilterChange}
    onCopied={props.onCopied}
  />
);

const DetailCatalogSection = (props: CatalogSectionProps) => (
  <InspectorFocusScope selected={props.url.file}>
    <DetailMaster {...props} />
    <CatalogBlock scan={props.scan} detail={props.detail} url={props.url} setUrl={props.setUrl} />
  </InspectorFocusScope>
);

interface ScanDetailBodyProps {
  readonly api: DashboardApi;
  readonly scan: ApiScanDetail;
  readonly detail: ScanDetail;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly openStream?: OpenStream;
}

const ScanLiveArea = ({
  api,
  scan,
  detail,
  setUrl,
  openStream,
  announcement,
  onShowErrors,
}: ScanDetailBodyProps & {
  readonly announcement: string;
  readonly onShowErrors: () => void;
}) => (
  <>
    <LiveSection
      scan={scan}
      api={api}
      detail={detail}
      announcement={announcement}
      {...(openStream === undefined ? {} : { openStream })}
    />
    <ProblemSpots
      files={detail.catalogResource.data?.fileRows ?? []}
      totalFiles={scan.counts.files}
      scanId={scan.id}
      scannedAt={scan.finishedAt ?? scan.startedAt}
      setUrl={setUrl}
      onShowErrors={onShowErrors}
    />
  </>
);

const ScanTail = ({
  api,
  scan,
  detail,
  url,
  setUrl,
}: Pick<ScanDetailBodyProps, "api" | "scan" | "detail" | "url" | "setUrl">) => (
  <>
    <StreamOptionsError error={detail.streamOptions.error} />
    <AddStreamLayer
      open={detail.addDialogOpen || url.add !== null}
      loading={detail.streamOptions.loading}
      scan={scan}
      options={detail.missingStreams}
      api={api}
      url={url}
      onClose={detail.closeAddDialog}
      onStarted={detail.markJobStarted}
      onOpenScan={(scanId) => {
        detail.closeAddDialog();
        setUrl({ scan: scanId }, "push");
      }}
    />
  </>
);

const topSpotHeadline = (scan: ApiScanDetail, files: readonly ApiFileRow[]): string | undefined =>
  groupSpots(files, scan.counts.files)[0]?.headline;

/** Header plus the live, catalog and tail sections. */
const BodyHead = ({
  scan,
  detail,
  setUrl,
  primaryError,
}: Pick<ScanDetailBodyProps, "scan" | "detail" | "setUrl"> & {
  readonly primaryError: string | undefined;
}) => (
  <>
    <DetailHeader
      scan={scan}
      detail={detail}
      setUrl={setUrl}
      {...(primaryError === undefined ? {} : { primaryError })}
    />
    <CachePermissionsNotice warning={scan.cachePermissionsWarning} />
    <ExportNotices path={detail.exportPath} failed={detail.exportError} />
  </>
);

const liveAreaOf = (
  body: ScanDetailBodyProps,
  liveMessage: string,
  setTreeFilter: (filter: TreeFilter) => void,
) => (
  <ScanLiveArea
    api={body.api}
    scan={body.scan}
    detail={body.detail}
    url={body.url}
    setUrl={body.setUrl}
    announcement={liveMessage}
    {...(body.openStream === undefined ? {} : { openStream: body.openStream })}
    onShowErrors={() => {
      setTreeFilter("errors");
    }}
  />
);

/** Live area, catalog and tail under the header. */
interface BodySectionsProps {
  readonly body: ScanDetailBodyProps;
  readonly liveMessage: string;
  readonly treeFilter: TreeFilter;
  readonly setTreeFilter: (filter: TreeFilter) => void;
  readonly setLiveMessage: (message: string) => void;
}

const BodySections = ({
  body,
  liveMessage,
  treeFilter,
  setTreeFilter,
  setLiveMessage,
}: BodySectionsProps) => (
  <>
    {liveAreaOf(body, liveMessage, setTreeFilter)}
    <DetailCatalogSection
      api={body.api}
      scan={body.scan}
      detail={body.detail}
      url={body.url}
      setUrl={body.setUrl}
      treeFilter={treeFilter}
      onTreeFilterChange={setTreeFilter}
      onCopied={setLiveMessage}
    />
    <ScanTail
      api={body.api}
      scan={body.scan}
      detail={body.detail}
      url={body.url}
      setUrl={body.setUrl}
    />
  </>
);

export const ScanDetailBody = (props: ScanDetailBodyProps): React.JSX.Element => {
  const { api, scan, detail, url, setUrl, openStream } = props;
  const [treeFilter, setTreeFilter] = useState<TreeFilter>("all");
  const [liveMessage, setLiveMessage] = useState("");
  const fileRows = detail.catalogResource.data?.fileRows ?? [];
  const primaryError = topSpotHeadline(scan, fileRows);
  return (
    <section aria-label="scan detail" className="py-2">
      <BodyHead scan={scan} detail={detail} setUrl={setUrl} primaryError={primaryError} />
      <BodySections
        body={{
          api,
          scan,
          detail,
          url,
          setUrl,
          ...(openStream === undefined ? {} : { openStream }),
        }}
        liveMessage={liveMessage}
        treeFilter={treeFilter}
        setTreeFilter={setTreeFilter}
        setLiveMessage={setLiveMessage}
      />
    </section>
  );
};
