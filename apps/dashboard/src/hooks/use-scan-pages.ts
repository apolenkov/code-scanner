import { useCallback, useEffect, useReducer, useRef } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";
import { PAGE_SIZE } from "../api/dashboard-api.js";
import type { ApiScanSummary, ScanListPage } from "../api/types.js";

/** Accumulating pager for the scan history: resets and refetches when the
 * repo filter changes, appends pages as the sentinel scrolls into view.
 * Race policy: every filter change opens a new request epoch and
 * every settled action carries the epoch it was fetched under; the reducer
 * drops actions from an older epoch, so a late first-page or next-page
 * response can never write into a newer list — even when the repo key
 * cycles back (A → B → A) and the stale action's repo matches again. */

interface ScanPagesState {
  readonly repo: string | null;
  readonly epoch: number;
  readonly scans: readonly ApiScanSummary[];
  readonly total: number;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: Error | undefined;
}

type SettledAction =
  | { readonly type: "first"; items: readonly ApiScanSummary[]; total: number }
  | { readonly type: "page"; items: readonly ApiScanSummary[]; total: number }
  | { readonly type: "failed"; error: Error };

type ScanPagesAction =
  | ({ readonly epoch: number } & SettledAction)
  | {
      readonly type: "reset";
      readonly repo: string | null;
      readonly epoch: number;
    }
  | { readonly type: "more"; readonly epoch: number };

const INITIAL: ScanPagesState = {
  repo: null,
  epoch: 0,
  scans: [],
  total: 0,
  loading: true,
  loadingMore: false,
  error: undefined,
};

const applySettled = (
  state: ScanPagesState,
  action: { readonly epoch: number } & SettledAction,
): ScanPagesState => {
  if (action.epoch !== state.epoch) {
    return state;
  }
  switch (action.type) {
    case "first":
      return {
        repo: state.repo,
        epoch: state.epoch,
        scans: action.items,
        total: action.total,
        loading: false,
        loadingMore: false,
        error: undefined,
      };
    case "page":
      return {
        ...state,
        scans: [...state.scans, ...action.items],
        total: action.total,
        loading: false,
        loadingMore: false,
        error: undefined,
      };
    case "failed":
      return {
        ...state,
        loading: false,
        loadingMore: false,
        error: action.error,
      };
  }
};

const reduce = (
  state: ScanPagesState,
  action: ScanPagesAction,
): ScanPagesState => {
  switch (action.type) {
    case "reset":
      return { ...INITIAL, repo: action.repo, epoch: action.epoch };
    case "more":
      return action.epoch !== state.epoch || state.loadingMore
        ? state
        : { ...state, loadingMore: true };
    default:
      return applySettled(state, action);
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

/** Settles a page fetch into an epoch-tagged action — dropped if a newer
 * filter epoch started before the response arrived. */
const dispatchPage = (
  settled: Promise<ScanListPage>,
  epoch: number,
  type: "first" | "page",
  dispatch: (action: ScanPagesAction) => void,
): void => {
  void settled.then(
    (page) => dispatch({ type, epoch, items: page.scans, total: page.total }),
    (error: unknown) =>
      dispatch({ type: "failed", epoch, error: toError(error) }),
  );
};

/** First page on mount / repo change; each run mints the next epoch and
exposed `retry` restarts the listing from page one (clears a page error). */
const useFirstPage = (
  api: DashboardApi,
  repo: string | null,
  dispatch: (action: ScanPagesAction) => void,
): {
  readonly epochRef: { readonly current: number };
  readonly retry: () => void;
} => {
  const epochRef = useRef(0);
  const restart = useCallback(() => {
    const epoch = epochRef.current + 1;
    epochRef.current = epoch;
    dispatch({ type: "reset", repo, epoch });
    dispatchPage(fetchScans(api, repo, 0), epoch, "first", dispatch);
  }, [api, repo, dispatch]);
  useEffect(() => {
    restart();
  }, [restart]);
  return { epochRef, retry: restart };
};

export const useScanPages = (
  api: DashboardApi,
  repo: string | null,
): ScanPages => {
  const [state, dispatch] = useReducer(reduce, INITIAL);
  const { epochRef, retry } = useFirstPage(api, repo, dispatch);

  const loadMore = useCallback(() => {
    // Between a repo change and its `reset` dispatch the state still belongs
    // to the old repo — a sentinel firing in that gap must not page the new
    // filter at the old offset. The epoch check also stops a stale render's
    // callback whose repo prop still matches the stale state.
    if (
      state.epoch !== epochRef.current ||
      state.repo !== repo ||
      state.loading ||
      state.loadingMore ||
      state.scans.length >= state.total
    ) {
      return;
    }
    dispatch({ type: "more", epoch: state.epoch });
    dispatchPage(
      fetchScans(api, repo, state.scans.length),
      state.epoch,
      "page",
      dispatch,
    );
  }, [
    api,
    repo,
    epochRef,
    state.epoch,
    state.repo,
    state.loading,
    state.loadingMore,
    state.scans.length,
    state.total,
  ]);

  // While the filter prop and the settled state disagree the response is
  // still in flight — show the fresh loading state, not the old repo's rows.
  // A failed page clears hasMore: auto-paging and the sentinel pause on
  // the error instead of requesting the same page forever; retry restarts.
  return { ...visibleList(state, repo), loadMore, retry };
};

const visibleList = (
  state: ScanPagesState,
  repo: string | null,
): Pick<
  ScanPages,
  "scans" | "total" | "loading" | "loadingMore" | "hasMore" | "error"
> => ({
  ...(state.repo === repo ? state : INITIAL),
  hasMore:
    state.repo === repo &&
    state.error === undefined &&
    state.scans.length < state.total,
});
