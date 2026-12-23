import { useCallback, useState } from "react";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import type { ApiScanDetail, DriftInfo, ScanListPage, StreamOptions } from "../../api/types.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";
import type { Resource } from "../use-now/use-resource.js";
import { useResource } from "../use-now/use-resource.js";

/** Async resources behind the new-scan form: probed stream options,
 * recent targets for the datalist, and the resumed scan's
 * detail/drift while `?resume=` is set. */

const RECENT_TARGET_LIMIT = 8;

export interface StreamOptionsResource extends Resource<StreamOptions> {
  readonly reloadFresh: () => void;
}

export interface ResumeDrift {
  readonly scanId: string;
  readonly drift: DriftInfo;
}

export interface ScanResources {
  readonly streamOptions: StreamOptionsResource;
  readonly recentScans: Resource<ScanListPage>;
  readonly resume: Resource<ApiScanDetail | null>;
  readonly resumeDrift: Resource<ResumeDrift | null>;
}

const useResumeScan = (api: DashboardApi, resumeId: string | null) =>
  useResource(
    useCallback(
      () => (resumeId === null ? Promise.resolve(null) : api.scan(resumeId)),
      [api, resumeId],
    ),
  );

const useResumeDrift = (api: DashboardApi, resumeId: string | null) =>
  useResource(
    useCallback(
      () =>
        resumeId === null
          ? Promise.resolve(null)
          : api.drift(resumeId).then((drift) => ({ scanId: resumeId, drift })),
      [api, resumeId],
    ),
  );

export const useScanResources = (api: DashboardApi, url: UrlState): ScanResources => {
  const [freshNonce, setFreshNonce] = useState(0);
  const probed = useResource(
    useCallback(() => (freshNonce > 0 ? api.streams(true) : api.streams()), [api, freshNonce]),
  );
  const streamOptions = {
    ...probed,
    reloadFresh: () => {
      setFreshNonce((tick) => tick + 1);
    },
  };
  const recentScans = useResource(
    useCallback(() => api.listScans({ limit: RECENT_TARGET_LIMIT, offset: 0 }), [api]),
  );
  const resume = useResumeScan(api, url.resume);
  const resumeDrift = useResumeDrift(api, url.resume);
  return { streamOptions, recentScans, resume, resumeDrift };
};
