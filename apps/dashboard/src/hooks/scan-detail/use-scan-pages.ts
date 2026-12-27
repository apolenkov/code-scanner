import { useCallback, useEffect, useReducer } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { PAGE_SIZE } from "../../api/contract/dashboard-api.js";
import type { ApiScanSummary, ScanListPage } from "../../api/types.js";

/** Accumulating pager for the scan history: resets and refetches when the
 * repo filter changes, appends pages as the sentinel scrolls into view.
 * Race policy: every filter change opens a new request epoch and
 * every settled action carries the epoch it was fetched under; the reducer
 * drops actions from an older epoch, so a late first-page or next-page
 * response can never write into a newer list — even when the repo key
 * cycles back (A → B → A) and the stale action's repo matches again. */

interface ScanPageRequest {
  readonly kind: "first" | "page";
  readonly epoch: number;
  readonly repo: string | null;
  readonly offset: number;
}

interface ScanPagesState {
  readonly repo: string | null;
  readonly epoch: number;
  readonly scans: readonly ApiScanSummary[];
  /** Offset into server rows, independent of overlaps in the displayed list. */
  readonly nextOffset: number;
  readonly total: number;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: Error | undefined;
  readonly request: ScanPageRequest | null;
}

type ScanPagesAction =
  | { readonly type: "restart"; readonly repo: string | null }
  | {
      readonly type: "more";
      readonly epoch: number;
      readonly repo: string | null;
      readonly offset: number;
    }
  | {
      readonly type: "settled";
      readonly epoch: number;
      readonly kind: "first" | "page";
      readonly items: readonly ApiScanSummary[];
      readonly total: number;
    }
  | {
      readonly type: "failed";
      readonly epoch: number;
      readonly error: Error;
    };

const INITIAL: ScanPagesState = {
  repo: null,
  epoch: 0,
  scans: [],
  nextOffset: 0,
  total: 0,
  loading: true,
  loadingMore: false,
  error: undefined,
  request: null,
};

const restartState = (state: ScanPagesState, repo: string | null): ScanPagesState => {
  const epoch = state.epoch + 1;
  return {
    repo,
    epoch,
    scans: [],
    nextOffset: 0,
    total: 0,
    loading: true,
    loadingMore: false,
    error: undefined,
    request: { kind: "first", epoch, repo, offset: 0 },
  };
};

const moreState = (
  state: ScanPagesState,
  action: Extract<ScanPagesAction, { readonly type: "more" }>,
): ScanPagesState => {
  if (
    action.epoch !== state.epoch ||
    action.repo !== state.repo ||
    state.loading ||
    state.loadingMore ||
    state.request !== null ||
    action.offset !== state.nextOffset ||
    state.nextOffset >= state.total
  ) {
    return state;
  }
  return {
    ...state,
    loadingMore: true,
    request: {
      kind: "page",
      epoch: state.epoch,
      repo: state.repo,
      offset: action.offset,
    },
  };
};

const mergeScans = (
  previous: readonly ApiScanSummary[],
  items: readonly ApiScanSummary[],
): readonly ApiScanSummary[] => [
  ...new Map([...previous, ...items].map((scan) => [scan.id, scan])).values(),
];

const settledState = (
  state: ScanPagesState,
  action: Extract<ScanPagesAction, { readonly type: "settled" }>,
): ScanPagesState => {
  if (action.epoch !== state.epoch) {
    return state;
  }
  const offset = action.kind === "first" ? 0 : state.nextOffset;
  return {
    ...state,
    scans: mergeScans(action.kind === "first" ? [] : state.scans, action.items),
    nextOffset: action.items.length === 0 ? action.total : offset + action.items.length,
    total: action.total,
    loading: false,
    loadingMore: false,
    error: undefined,
    request: null,
  };
};

const reduce = (state: ScanPagesState, action: ScanPagesAction): ScanPagesState => {
  switch (action.type) {
    case "restart":
      return restartState(state, action.repo);
    case "more":
      return moreState(state, action);
    case "settled":
      return settledState(state, action);
    case "failed":
      if (action.epoch !== state.epoch) {
        return state;
      }
      return {
        ...state,
        loading: false,
        loadingMore: false,
        error: action.error,
        request: null,
      };
  }
};

const toError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

export interface ScanPages {
  readonly scans: readonly ApiScanSummary[];
  readonly total: number;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly hasMore: boolean;
  readonly error: Error | undefined;
  readonly loadMore: () => void;
  /** Restart the listing from the first page; clears a page error so
   * auto-paging (projects) and the sentinel (history) may continue. */
  readonly retry: () => void;
}

const fetchScans = (
  api: DashboardApi,
  repo: string | null,
  offset: number,
): Promise<ScanListPage> =>
  api.listScans({
    limit: PAGE_SIZE,
    offset,
    ...(repo === null ? {} : { repo }),
  });

interface PageFetchArgs {
  readonly api: DashboardApi;
  readonly request: ScanPageRequest;
  readonly dispatch: (action: ScanPagesAction) => void;
  readonly signal: AbortSignal;
}

const startPageFetch = ({ api, request, dispatch, signal }: PageFetchArgs): void => {
  void fetchScans(api, request.repo, request.offset).then(
    (page) => {
      if (!signal.aborted) {
        dispatch({
          type: "settled",
          epoch: request.epoch,
          kind: request.kind,
          items: page.scans,
          total: page.total,
        });
      }
    },
    (error: unknown) => {
      if (!signal.aborted) {
        dispatch({ type: "failed", epoch: request.epoch, error: toError(error) });
      }
    },
  );
};

const usePageRequest = (
  api: DashboardApi,
  request: ScanPageRequest | null,
  dispatch: (action: ScanPagesAction) => void,
): void => {
  useEffect(() => {
    if (request === null) {
      return;
    }
    const controller = new AbortController();
    startPageFetch({ api, request, dispatch, signal: controller.signal });
    return () => {
      controller.abort();
    };
  }, [api, request, dispatch]);
};

const visibleList = (
  state: ScanPagesState,
  repo: string | null,
): Pick<ScanPages, "scans" | "total" | "loading" | "loadingMore" | "hasMore" | "error"> => ({
  ...(state.repo === repo ? state : INITIAL),
  hasMore: state.repo === repo && state.error === undefined && state.nextOffset < state.total,
});

interface PageActions {
  readonly loadMore: () => void;
  readonly retry: () => void;
}

const usePageActions = (
  state: ScanPagesState,
  repo: string | null,
  dispatch: (action: ScanPagesAction) => void,
): PageActions => {
  const loadMore = useCallback((): void => {
    dispatch({ type: "more", epoch: state.epoch, repo, offset: state.nextOffset });
  }, [state.epoch, state.nextOffset, repo, dispatch]);
  const retry = useCallback((): void => {
    dispatch({ type: "restart", repo });
  }, [repo, dispatch]);
  return { loadMore, retry };
};

export const useScanPages = (api: DashboardApi, repo: string | null): ScanPages => {
  const [state, dispatch] = useReducer(reduce, INITIAL);
  useEffect(() => {
    dispatch({ type: "restart", repo });
  }, [api, repo]);
  usePageRequest(api, state.request, dispatch);
  const { loadMore, retry } = usePageActions(state, repo, dispatch);
  // While the filter prop and the settled state disagree the response is
  // still in flight — show the fresh loading state, not the old repo's rows.
  // A failed page clears hasMore: auto-paging and the sentinel pause on
  // the error instead of requesting the same page forever; retry restarts.
  return { ...visibleList(state, repo), loadMore, retry };
};
