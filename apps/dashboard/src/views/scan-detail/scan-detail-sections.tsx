// Presentational sections of the scan-detail view: header, export
// notices, live run panel, catalog and the add-stream layer. Stateless —
// every prop comes from the useScanDetail view-model.

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { ApiScanDetail, StreamOption } from "../../api/types.js";
import { AddStreamDialog } from "../../components/add-stream/add-stream-dialog.js";
import { CatalogView } from "../../components/catalog/catalog-view.js";
import { GateLanes } from "../../components/gate-lanes/gate-lanes.js";
import { ModalFrame } from "../../components/modal/modal-frame.js";
import { RunningPanel } from "../../components/running-panel/running-panel.js";
import { FileTotals } from "../../components/scan-summary/scan-facts.js";
import { ScanHeader } from "../../components/scan-summary/scan-header.js";
import type { CatalogData, CatalogFiles } from "../../hooks/catalog/use-catalog-resource.js";
import type { NavMode } from "../../hooks/common/use-url-state.js";
import type { ScanDetail } from "../../hooks/scan-detail/use-scan-detail.js";
import type { OpenStream } from "../../hooks/scan-detail/use-scan-progress.js";
import type { UrlState } from "../../model/url-state.js";

interface CatalogSectionProps {
  readonly loading: boolean;
  readonly error: Error | undefined;
  readonly catalog: CatalogData | undefined;
  readonly files: CatalogFiles;
  readonly coverage: ApiScanDetail["coverage"];
  readonly selectedStreams: readonly string[];
  readonly piCoverage: ApiScanDetail["piCoverage"];
  readonly piProvenance: ApiScanDetail["piProvenance"];
  readonly reveal: boolean;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

export const CatalogSection = (props: CatalogSectionProps): React.JSX.Element => (
  <>
    {props.error !== undefined && (
      <p role="alert" className="py-3 text-xs text-accent">
        {props.error.message}
      </p>
    )}
    {props.loading && <p className="py-8 text-sm text-ink-2">loading catalog…</p>}
    {!props.loading && props.catalog !== undefined && (
      <CatalogView
        findings={props.catalog.findings}
        files={props.files}
        coverage={props.coverage}
        selectedStreams={props.selectedStreams}
        {...(props.piCoverage === undefined ? {} : { piCoverage: props.piCoverage })}
        {...(props.piProvenance === undefined ? {} : { piProvenance: props.piProvenance })}
        excerptMode={props.reveal ? "not-stored" : "masked"}
        url={props.url}
        setUrl={props.setUrl}
        truncated={props.catalog.truncated}
      />
    )}
  </>
);

interface AddStreamLayerProps {
  readonly open: boolean;
  readonly loading: boolean;
  readonly scan: ApiScanDetail;
  readonly options: readonly StreamOption[];
  readonly api: DashboardApi;
  readonly url: UrlState;
  readonly onClose: () => void;
  readonly onStarted: (jobId: number) => void;
  readonly onOpenScan: (scanId: string) => void;
}

export const AddStreamLayer = (props: AddStreamLayerProps): React.JSX.Element | null => {
  if (!props.open) {
    return null;
  }
  if (props.loading) {
    return (
      <ModalFrame label="Add stream" onClose={props.onClose}>
        <p className="text-sm text-ink">loading available streams…</p>
      </ModalFrame>
    );
  }
  return (
    <AddStreamDialog
      scan={props.scan}
      options={props.options}
      api={props.api}
      {...(props.url.add === null || props.url.add === "open"
        ? {}
        : { initialStream: props.url.add })}
      onClose={props.onClose}
      onStarted={props.onStarted}
      onOpenScan={props.onOpenScan}
    />
  );
};

export const ExportNotices = ({
  path,
  failed,
}: {
  readonly path: string | null;
  readonly failed: boolean;
}): React.JSX.Element => (
  <>
    {path !== null && (
      <p className="py-2 text-xs text-ink-2">
        Report saved to <code className="font-mono text-ink">{path}</code>
      </p>
    )}
    {failed && (
      <p role="alert" className="py-2 text-xs text-accent">
        Report export failed
      </p>
    )}
  </>
);

export const DetailHeader = ({
  scan,
  detail,
  setUrl,
  primaryError,
}: {
  readonly scan: ApiScanDetail;
  readonly detail: ScanDetail;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly primaryError?: string;
}): React.JSX.Element => (
  <ScanHeader
    scan={scan}
    onResume={() => {
      setUrl({ view: "new", resume: scan.id, scan: null }, "push");
    }}
    onAddStream={detail.openAddDialog}
    onExport={detail.exportCurrent}
    exporting={detail.exporting}
    {...(primaryError === undefined ? {} : { primaryError })}
  />
);

interface LiveSectionProps {
  readonly scan: ApiScanDetail;
  readonly api: DashboardApi;
  readonly detail: ScanDetail;
  readonly openStream?: OpenStream;
  readonly announcement?: string;
}

// During preflight the new job owns the stream but has no run row yet.
const subscriptionKey = (scan: ApiScanDetail) => {
  const last = scan.runs.at(-1);
  return scan.activeJob !== null && last?.status !== "running"
    ? `after-${String(last?.runId)}`
    : last?.runId;
};

const LiveRunning = ({ scan, api, detail, openStream, announcement = "" }: LiveSectionProps) => (
  // Each chained job owns a fresh progress subscription, terminal flag and ETA.
  <RunningPanel
    key={detail.pendingJobId ?? subscriptionKey(scan)}
    scan={scan}
    api={api}
    stopRequest={detail.stopRequest}
    announcement={announcement}
    onJobStarted={detail.markJobStarted}
    {...(openStream === undefined ? {} : { openStream })}
    {...(detail.pendingJobId === undefined ? {} : { pendingJobId: detail.pendingJobId })}
    {...(detail.catalogResource.data?.fileRows === undefined
      ? {}
      : { fileRows: detail.catalogResource.data.fileRows })}
    onTerminal={detail.refreshAfterJob}
  />
);

const SettledGates = ({ scan, api, detail, announcement = "" }: LiveSectionProps) => (
  // Settled scans have no live panel, but gate tails still need their
  // controls — and clipboard feedback still needs its announcement
  // region, which stays mounted (empty is fine).
  <>
    <FileTotals rows={detail.catalogResource.data?.fileRows} total={scan.counts.files} />
    {scan.gates !== undefined && (
      <GateLanes
        scanId={scan.id}
        status={scan.status}
        gates={scan.gates}
        selected={scan.request?.streams ?? scan.streams}
        now={scan.finishedAt ?? scan.startedAt}
        sinceAt={scan.startedAt}
        api={api}
        onJobStarted={detail.markJobStarted}
        {...(scan.interrupted === true ? { interrupted: true as const } : {})}
      />
    )}
    <div role="status" aria-live="polite" className="sr-only">
      {announcement}
    </div>
  </>
);

export const LiveSection = (props: LiveSectionProps): React.JSX.Element =>
  props.detail.showLive ? <LiveRunning {...props} /> : <SettledGates {...props} />;

export const StreamOptionsError = ({
  error,
}: {
  readonly error: Error | undefined;
}): React.JSX.Element | null =>
  error === undefined ? null : (
    <p role="alert" className="py-2 text-xs text-accent">
      {error.message}
    </p>
  );
