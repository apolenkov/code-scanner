import { useCallback, useEffect, useMemo, useState } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { ApiScanDetail, StreamOption, StreamOptions } from "../../api/types.js";
import { toViewerFileVerdicts } from "../../model/files/file-adapter.js";
import { activeRetry } from "../../model/progress/gate-lanes.js";
import { findMissingStreams } from "../../model/scan/stream-options.js";
import type { UrlState } from "../../model/url-state.js";
import type { CatalogData, CatalogFiles } from "../catalog/use-catalog-resource.js";
import { useCatalogResource } from "../catalog/use-catalog-resource.js";
import { useResource } from "../common/use-resource.js";
import type { NavMode } from "../common/use-url-state.js";
import { useStopRequest } from "./streams/use-stop-request.js";

/** Data and actions behind the scan-detail view: scan + catalog + stream
 * options resources, the add-stream job bookkeeping and report export. */

const isLive = (scan: ApiScanDetail | undefined, pendingJobId: number | undefined): boolean =>
  scan !== undefined &&
  ((scan.status === "running" && scan.interrupted !== true) ||
    scan.activeJob !== null ||
    pendingJobId !== undefined);

const toError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

const JOB_REFRESH_MS = 2000;

// A fresh snapshot schedules another poll after a transient failure.
const needsRefresh = (scan: ApiScanDetail): boolean =>
  scan.activeJob !== null || activeRetry(scan.gates) !== undefined;

const recoverJob = (scan: ApiScanDetail): ApiScanDetail | undefined =>
  needsRefresh(scan) ? { ...scan } : undefined;

const useScanResource = (api: DashboardApi, scanId: string) => {
  const resource = useResource(
    useCallback(() => api.scan(scanId), [api, scanId]),
    recoverJob,
  );
  const { data, reload } = resource;
  useEffect(() => {
    if (data === undefined || !needsRefresh(data)) return;
    const timer = setTimeout(reload, JOB_REFRESH_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [data, reload]);
  return resource;
};

/** Live catalog refresh: one reload per tick while the scan runs. */
const LIVE_RELOAD_MS = 5000;

const useCatalogPoll = (live: boolean, reload: () => void): void => {
  useEffect(() => {
    if (!live) {
      return;
    }
    const timer = setInterval(reload, LIVE_RELOAD_MS);
    return () => {
      clearInterval(timer);
    };
  }, [live, reload]);
};

/** Planned scope, read once per scan; null (404, truncated) means no
 * per-folder percent — never an error in the UI. */
const usePlannedResource = (api: DashboardApi, scanId: string) =>
  useResource(useCallback(() => api.planned(scanId), [api, scanId]));

const usePlannedView = (api: DashboardApi, scanId: string) => {
  const resource = usePlannedResource(api, scanId);
  return {
    plannedPaths: resource.data?.paths,
    plannedTruncated: resource.data?.truncated ?? false,
  };
};

/** Viewer verdicts for the catalog rows; adapter failures surface as
 * a catalog error instead of crashing the render. */
const useAdaptedFiles = (data: CatalogData | undefined) =>
  useMemo((): {
    readonly files: CatalogFiles;
    readonly error: Error | undefined;
  } => {
    try {
      return {
        files: data === undefined ? [] : toViewerFileVerdicts(data.fileRows, data.findings),
        error: undefined,
      };
    } catch (error: unknown) {
      return { files: [], error: toError(error) };
    }
  }, [data]);

const useStreamOptions = (api: DashboardApi) =>
  useResource(useCallback(() => api.streams(), [api]));

/** Add-stream job state: a job marked started keeps the panel "live" until
 * the progress channel reports a terminal status (refreshAfterJob). */
const useStartedJob = (reload: () => void) => {
  const [lastJobId, setLastJobId] = useState<number | undefined>(undefined);
  const [pendingJobId, setPendingJobId] = useState<number | undefined>(undefined);
  const refreshAfterJob = (): void => {
    setPendingJobId(undefined);
    reload();
  };
  const markJobStarted = (jobId: number): void => {
    setLastJobId(jobId);
    setPendingJobId(jobId);
    reload();
  };
  return { pendingJobId, lastJobId, refreshAfterJob, markJobStarted };
};

/** Add-stream dialog open state, mirrored in the `?add=` URL parameter.
 * The URL is the single source of truth: browser Back (or any programmatic
 * URL change) closes the dialog instead of leaving the two out of sync. */
const useAddDialog = (
  url: UrlState,
  setUrl: (patch: Partial<UrlState>, mode: NavMode) => void,
) => ({
  addDialogOpen: url.add !== null,
  openAddDialog: (): void => {
    setUrl({ add: "open" }, "push");
  },
  closeAddDialog: (): void => {
    setUrl({ add: null }, "replace");
  },
});

const useExportReport = (api: DashboardApi, scanId: string) => {
  const [exporting, setExporting] = useState(false);
  const [exportPath, setExportPath] = useState<string | null>(null);
  const [exportError, setExportError] = useState(false);
  const exportCurrent = (): void => {
    setExporting(true);
    // The previous artefact is not this request's result: clear it so the
    // panel cannot show a stale path next to a fresh export.
    setExportPath(null);
    setExportError(false);
    void api
      .exportReport(scanId)
      .then(({ outDir }) => {
        setExportPath(outDir);
      })
      .catch(() => {
        setExportError(true);
      })
      .finally(() => {
        setExporting(false);
      });
  };
  return { exporting, exportPath, exportError, exportCurrent };
};

const detailDerived = (
  scan: ApiScanDetail | undefined,
  pendingJobId: number | undefined,
  streamOptions: StreamOptions | undefined,
) => ({
  showLive: isLive(scan, pendingJobId),
  pendingJobId,
  missingStreams: findMissingStreams(scan, streamOptions?.options ?? []),
});

interface ScanDetailDeps {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

interface ScanDetailCore {
  readonly scanResource: ReturnType<typeof useScanResource>;
  readonly catalogResource: ReturnType<typeof useCatalogResource>;
  readonly streamOptions: ReturnType<typeof useStreamOptions>;
  readonly planned: ReturnType<typeof usePlannedView>;
  readonly adapted: ReturnType<typeof useAdaptedFiles>;
  readonly derived: ReturnType<typeof detailDerived>;
  readonly job: ReturnType<typeof useStartedJob>;
  readonly dialog: ReturnType<typeof useAddDialog>;
  readonly exportReport: ReturnType<typeof useExportReport>;
  readonly stopRequest: ReturnType<typeof useStopRequest>;
}

interface DetailControlDeps {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly scanResource: ReturnType<typeof useScanResource>;
  readonly job: ReturnType<typeof useStartedJob>;
}

const useDetailControls = ({ api, scanId, url, setUrl, scanResource, job }: DetailControlDeps) => {
  const dialog = useAddDialog(url, setUrl);
  const exportReport = useExportReport(api, scanId);
  const stopJobId = job.lastJobId ?? scanResource.data?.runs.at(-1)?.runId;
  const stopRequest = useStopRequest({
    api,
    scanId,
    onSent: scanResource.reload,
    ...(stopJobId === undefined ? {} : { jobId: stopJobId }),
  });
  return { dialog, exportReport, stopRequest };
};

const useDetailCore = ({ api, scanId, url, setUrl }: ScanDetailDeps): ScanDetailCore => {
  const scanResource = useScanResource(api, scanId);
  const catalogResource = useCatalogResource(api, scanId);
  const planned = usePlannedView(api, scanId);
  const streamOptions = useStreamOptions(api);
  const reloadAll = (): void => {
    scanResource.reload();
    catalogResource.reload();
  };
  const job = useStartedJob(reloadAll);
  const controls = useDetailControls({ api, scanId, url, setUrl, scanResource, job });
  const adapted = useAdaptedFiles(catalogResource.data);
  const derived = detailDerived(scanResource.data, job.pendingJobId, streamOptions.data);
  useCatalogPoll(derived.showLive, catalogResource.poll);
  return {
    scanResource,
    catalogResource,
    streamOptions,
    planned,
    adapted,
    derived,
    job,
    ...controls,
  };
};

export interface ScanDetail {
  readonly scanResource: ReturnType<typeof useScanResource>;
  readonly catalogResource: ReturnType<typeof useCatalogResource>;
  readonly streamOptions: ReturnType<typeof useStreamOptions>;
  readonly files: CatalogFiles;
  readonly catalogError: Error | undefined;
  readonly plannedPaths: readonly string[] | undefined;
  readonly plannedTruncated: boolean;
  readonly showLive: boolean;
  readonly pendingJobId: number | undefined;
  readonly missingStreams: readonly StreamOption[];
  readonly refreshAfterJob: () => void;
  readonly markJobStarted: (jobId: number) => void;
  readonly addDialogOpen: boolean;
  readonly openAddDialog: () => void;
  readonly closeAddDialog: () => void;
  readonly exporting: boolean;
  readonly exportPath: string | null;
  readonly exportError: boolean;
  readonly exportCurrent: () => void;
  readonly stopRequest: ReturnType<typeof useStopRequest>;
}

/** The whole view-model the scan-detail view renders through. */
export const useScanDetail = (deps: ScanDetailDeps): ScanDetail => {
  const {
    scanResource,
    catalogResource,
    streamOptions,
    planned,
    adapted,
    derived,
    job,
    dialog,
    exportReport,
    stopRequest,
  } = useDetailCore(deps);
  return {
    scanResource,
    catalogResource,
    streamOptions,
    files: adapted.files,
    catalogError: adapted.error,
    plannedPaths: planned.plannedPaths,
    plannedTruncated: planned.plannedTruncated,
    ...derived,
    refreshAfterJob: job.refreshAfterJob,
    markJobStarted: job.markJobStarted,
    ...dialog,
    ...exportReport,
    stopRequest,
  };
};
