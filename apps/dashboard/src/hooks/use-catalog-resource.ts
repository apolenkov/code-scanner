/** Live catalog resource: findings + file rows with at most one fetch
 * in flight. A reload that lands mid-flight — notably the terminal
 * refreshAfterJob — arms one trailing refetch, so the catalog cannot
 * freeze on pre-terminal data. */

import { useCallback, useRef } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";
import {
  CATALOG_ROW_CAP,
  FILES_PAGE_SIZE,
  FINDINGS_PAGE_SIZE,
} from "../api/dashboard-api.js";
import { fetchAllPages } from "../api/paging.js";
import type { ApiFileRow } from "../api/types.js";
import { toViewerFileVerdicts } from "../model/file-adapter.js";
import { useResource } from "./use-resource.js";

export interface CatalogData {
  readonly findings: Awaited<ReturnType<DashboardApi["findings"]>>["items"];
  readonly fileRows: readonly ApiFileRow[];
  readonly truncated: boolean;
}

export type CatalogFiles = ReturnType<typeof toViewerFileVerdicts>;

const fetchCatalog = async (
  api: DashboardApi,
  scanId: string,
): Promise<CatalogData> => {
  const [findings, files] = await Promise.all([
    fetchAllPages(
      (offset) => api.findings(scanId, { limit: FINDINGS_PAGE_SIZE, offset }),
      CATALOG_ROW_CAP,
    ),
    fetchAllPages(
      (offset) => api.files(scanId, { limit: FILES_PAGE_SIZE, offset }),
      CATALOG_ROW_CAP,
    ),
  ]);
  return {
    findings: findings.items,
    fileRows: files.items,
    truncated: findings.truncated || files.truncated,
  };
};

export const useCatalogResource = (api: DashboardApi, scanId: string) => {
  const flying = useRef<Promise<CatalogData> | null>(null);
  const trailing = useRef<Promise<CatalogData> | null>(null);
  const loadCatalog = useCallback((): Promise<CatalogData> => {
    if (trailing.current !== null) {
      return trailing.current;
    }
    const startFresh = (): Promise<CatalogData> => {
      flying.current = fetchCatalog(api, scanId).finally(() => {
        flying.current = null;
      });
      return flying.current;
    };
    if (flying.current === null) {
      return startFresh();
    }
    const shared = flying.current;
    const settleTrailing = (): Promise<CatalogData> => {
      trailing.current = null;
      return startFresh();
    };
    const next = shared.then(settleTrailing, settleTrailing);
    trailing.current = next;
    return next;
  }, [api, scanId]);
  const resource = useResource(loadCatalog);
  const { reload } = resource;
  const poll = useCallback((): void => {
    // Scheduled ticks leave the current subscriber intact. Explicit reloads
    // still arm the trailing read needed by terminal job refreshes.
    if (flying.current === null && trailing.current === null) reload();
  }, [reload]);
  return { ...resource, poll };
};
