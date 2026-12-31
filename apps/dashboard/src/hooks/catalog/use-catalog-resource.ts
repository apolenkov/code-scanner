/** Live catalog resource: findings + file rows with at most one fetch
 * in flight. A reload that lands mid-flight — notably the terminal
 * refreshAfterJob — arms one trailing refetch, so the catalog cannot
 * freeze on pre-terminal data. */

import { useCallback, useEffect, useState } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import {
  CATALOG_ROW_CAP,
  FILES_PAGE_SIZE,
  FINDINGS_PAGE_SIZE,
} from "../../api/contract/dashboard-api.js";
import { fetchAllPages } from "../../api/http-api/paging.js";
import type { ApiFileRow } from "../../api/types.js";
import type { toViewerFileVerdicts } from "../../model/files/file-adapter.js";

export interface CatalogData {
  readonly findings: Awaited<ReturnType<DashboardApi["findings"]>>["items"];
  readonly fileRows: readonly ApiFileRow[];
  readonly truncated: boolean;
}

export type CatalogFiles = ReturnType<typeof toViewerFileVerdicts>;

const fetchCatalog = async (api: DashboardApi, scanId: string): Promise<CatalogData> => {
  // A failed endpoint must not free the in-flight slot while the other still reads.
  const [findings, files] = await Promise.allSettled([
    fetchAllPages(
      (offset) => api.findings(scanId, { limit: FINDINGS_PAGE_SIZE, offset }),
      CATALOG_ROW_CAP,
    ),
    fetchAllPages(
      (offset) => api.files(scanId, { limit: FILES_PAGE_SIZE, offset }),
      CATALOG_ROW_CAP,
    ),
  ]);
  if (findings.status === "rejected") throw toError(findings.reason);
  if (files.status === "rejected") throw toError(files.reason);
  return {
    findings: findings.value.items,
    fileRows: files.value.items,
    truncated: findings.value.truncated || files.value.truncated,
  };
};

const toError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

interface CatalogState {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly data: CatalogData | undefined;
  readonly error: Error | undefined;
  readonly loading: boolean;
  readonly inFlight: boolean;
  readonly trailing: boolean;
  readonly requestId: number;
}

const initialCatalogState = (api: DashboardApi, scanId: string): CatalogState => ({
  api,
  scanId,
  data: undefined,
  error: undefined,
  loading: true,
  inFlight: true,
  trailing: false,
  requestId: 1,
});

const startRequest = (state: CatalogState): CatalogState => ({
  ...state,
  inFlight: true,
  requestId: state.requestId + 1,
});

const requestReload = (state: CatalogState): CatalogState =>
  state.inFlight ? { ...state, trailing: true } : startRequest(state);

const requestPoll = (state: CatalogState): CatalogState =>
  state.inFlight || state.trailing ? state : startRequest(state);

interface SettlePayload {
  readonly data?: CatalogData;
  readonly error?: Error;
}

const settledState = (state: CatalogState, payload: SettlePayload): CatalogState => {
  const settled: CatalogState = {
    ...state,
    data: payload.data,
    error: payload.error,
    loading: false,
    inFlight: false,
  };
  if (!state.trailing) {
    return settled;
  }
  return startRequest({ ...settled, trailing: false });
};

interface CurrentMatch {
  readonly state: CatalogState;
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly requestId: number;
}

const isCurrent = ({ state, api, scanId, requestId }: CurrentMatch): boolean =>
  state.api === api && state.scanId === scanId && state.requestId === requestId;

interface FetchArgs {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly requestId: number;
  readonly signal: AbortSignal;
  readonly patch: (update: (state: CatalogState) => CatalogState) => void;
}

const runFetch = async ({ api, scanId, requestId, signal, patch }: FetchArgs): Promise<void> => {
  try {
    const data = await fetchCatalog(api, scanId);
    if (!signal.aborted) {
      patch((state) =>
        isCurrent({ state, api, scanId, requestId }) ? settledState(state, { data }) : state,
      );
    }
  } catch (error: unknown) {
    if (!signal.aborted) {
      patch((state) =>
        isCurrent({ state, api, scanId, requestId })
          ? settledState(state, { error: toError(error) })
          : state,
      );
    }
  }
};

interface CatalogStatePair {
  readonly state: CatalogState;
  readonly setStored: (update: (state: CatalogState) => CatalogState) => void;
}

const useCatalogState = (api: DashboardApi, scanId: string): CatalogStatePair => {
  const [stored, setStored] = useState<CatalogState>(() => initialCatalogState(api, scanId));
  const state =
    stored.api === api && stored.scanId === scanId ? stored : initialCatalogState(api, scanId);
  if (state !== stored) {
    setStored(state);
  }
  return { state, setStored };
};

interface CatalogFetchDeps {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly state: CatalogState;
  readonly setStored: (update: (state: CatalogState) => CatalogState) => void;
}

const useCatalogFetch = ({ api, scanId, state, setStored }: CatalogFetchDeps): void => {
  useEffect(() => {
    if (!state.inFlight) {
      return;
    }
    const controller = new AbortController();
    void runFetch({
      api,
      scanId,
      requestId: state.requestId,
      signal: controller.signal,
      patch: setStored,
    });
    return () => {
      controller.abort();
    };
  }, [api, scanId, state.inFlight, state.requestId, setStored]);
};

export interface CatalogResource {
  readonly data: CatalogData | undefined;
  readonly error: Error | undefined;
  readonly loading: boolean;
  readonly reload: () => void;
  readonly poll: () => void;
}

export const useCatalogResource = (api: DashboardApi, scanId: string): CatalogResource => {
  const { state, setStored } = useCatalogState(api, scanId);
  useCatalogFetch({ api, scanId, state, setStored });
  const reload = useCallback((): void => {
    setStored((current) =>
      current.api === api && current.scanId === scanId ? requestReload(current) : current,
    );
  }, [api, scanId, setStored]);
  const poll = useCallback((): void => {
    setStored((current) =>
      current.api === api && current.scanId === scanId ? requestPoll(current) : current,
    );
  }, [api, scanId, setStored]);
  return { data: state.data, error: state.error, loading: state.loading, reload, poll };
};
