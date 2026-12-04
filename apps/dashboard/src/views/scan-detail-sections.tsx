// Presentational sections of the scan-detail view: header, export
// notices, live run panel, catalog and the add-stream layer. Stateless —
// every prop comes from the useScanDetail view-model.

import type { DashboardApi } from "../api/dashboard-api.js";
import type { ApiScanDetail, StreamOption } from "../api/types.js";
import { AddStreamDialog } from "../components/add-stream-dialog.js";
import { CatalogView } from "../components/catalog-view.js";
import { GateLanes } from "../components/gate-lanes.js";
import { ModalFrame } from "../components/modal-frame.js";
import { RunningPanel } from "../components/running-panel.js";
import { ScanHeader } from "../components/scan-header.js";
import type {
  CatalogData,
  CatalogFiles,
} from "../hooks/use-catalog-resource.js";
import type { ScanDetail } from "../hooks/use-scan-detail.js";
import type { OpenStream } from "../hooks/use-scan-progress.js";
import type { NavMode } from "../hooks/use-url-state.js";
import type { UrlState } from "../model/url-state.js";

interface CatalogSectionProps {
  readonly loading: boolean;
  readonly error: Error | undefined;
  readonly catalog: CatalogData | undefined;
  readonly files: CatalogFiles;
  readonly coverage: ApiScanDetail["coverage"];
  readonly selectedStreams: readonly string[];
  readonly piCoverage: ApiScanDetail["piCoverage"];
  readonly piProvenance: ApiScanDetail["piProvenance"];
  readonly piGate: ApiScanDetail["piGate"];
  readonly reveal: boolean;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

export const CatalogSection = ({
  loading,
  error,
  catalog,
  files,
  coverage,
  selectedStreams,
  piCoverage,
  piProvenance,
  piGate,
  reveal,
  url,
  setUrl,
}: CatalogSectionProps) => (
  <>
    {error !== undefined && (
      <p role="alert" className="py-3 text-xs text-accent">
        {error.message}
      </p>
    )}
    {loading && <p className="py-8 text-sm text-ink-2">loading catalog…</p>}
    {!loading && catalog !== undefined && (
      <CatalogView
        findings={catalog.findings}
        files={files}
        coverage={coverage}
        selectedStreams={selectedStreams}
        {...(piCoverage === undefined ? {} : { piCoverage })}
        {...(piProvenance === undefined ? {} : { piProvenance })}
        {...(piGate === undefined ? {} : { piGate })}
        excerptMode={reveal ? "not-stored" : "masked"}
        url={url}
        setUrl={setUrl}
        truncated={catalog.truncated}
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

export const AddStreamLayer = ({
  open,
  loading,
  scan,
  options,
  api,
  url,
  onClose,
  onStarted,
  onOpenScan,
}: AddStreamLayerProps) => {
  if (!open) {
    return null;
  }
  if (loading) {
    return (
      <ModalFrame label="Add stream" onClose={onClose}>
        <p className="text-sm text-ink">loading available streams…</p>
      </ModalFrame>
    );
  }
  return (
    <AddStreamDialog
      scan={scan}
      options={options}
      api={api}
      {...(url.add === null || url.add === "open"
        ? {}
        : { initialStream: url.add })}
      onClose={onClose}
      onStarted={onStarted}
      onOpenScan={onOpenScan}
    />
  );
};

export const ExportNotices = ({
  path,
  failed,
}: {
  readonly path: string | null;
  readonly failed: boolean;
}) => (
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
}) => (
  <ScanHeader
    scan={scan}
    onResume={() =>
      setUrl({ view: "new", resume: scan.id, scan: null }, "push")
    }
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

const LiveRunning = ({
  scan,
  api,
  detail,
  openStream,
  announcement = "",
}: LiveSectionProps) => (
  <RunningPanel
    scan={scan}
    api={api}
    stopRequest={detail.stopRequest}
    announcement={announcement}
    onJobStarted={detail.markJobStarted}
    {...(openStream === undefined ? {} : { openStream })}
    {...(detail.pendingJobId === undefined
      ? {}
      : { pendingJobId: detail.pendingJobId })}
    {...(detail.catalogResource.data?.fileRows === undefined
      ? {}
      : { fileRows: detail.catalogResource.data.fileRows })}
    onTerminal={detail.refreshAfterJob}
  />
);

const SettledGates = ({
  scan,
  api,
  detail,
  announcement = "",
}: LiveSectionProps) => (
  // Settled scans have no live panel, but gate tails still need their
  // controls — and clipboard feedback still needs its announcement
  // region, which stays mounted (empty is fine).
  <>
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

export const LiveSection = (props: LiveSectionProps) =>
  props.detail.showLive ? (
    <LiveRunning {...props} />
  ) : (
    <SettledGates {...props} />
  );

export const StreamOptionsError = ({
  error,
}: {
  readonly error: Error | undefined;
}) =>
  error === undefined ? null : (
    <p role="alert" className="py-2 text-xs text-accent">
      {error.message}
    </p>
  );
