// The history store exposes paged scans but not a count or repository
// substring filter. Keep the list adaptation bounded to fixed pages and the
// requested slice.

import { basename } from "node:path";

import type { HistoryStore, ScanRecord } from "@codescan/history";

import type { UiScanListPage, UiScanListQuery } from "../cache-warning/dto.js";

const SCAN_PAGE_SIZE = 100;

interface ListState {
  readonly pageOffset: number;
  readonly total: number;
  readonly items: readonly ScanRecord[];
}

const matchesQuery = (
  record: ScanRecord,
  query: UiScanListQuery,
  repo: string | undefined,
): boolean =>
  (query.status === undefined || record.status === query.status) &&
  (repo === undefined || basename(record.targetDir).toLowerCase().includes(repo));

const pageItems = (
  matched: readonly ScanRecord[],
  query: UiScanListQuery,
  matchedBefore: number,
): readonly ScanRecord[] => {
  const start = Math.max(0, query.offset - matchedBefore);
  const end = Math.max(0, Math.min(matched.length, query.offset + query.limit - matchedBefore));
  return start < end ? matched.slice(start, end) : [];
};

interface CollectInput {
  readonly store: HistoryStore;
  readonly query: UiScanListQuery;
  readonly repo: string | undefined;
}

const collectScanPage = (input: CollectInput, state: ListState): ListState => {
  const { store, query, repo } = input;
  const page = store.listScans({ limit: SCAN_PAGE_SIZE, offset: state.pageOffset });
  if (page.length === 0) return state;
  const matched = page.filter((record) => matchesQuery(record, query, repo));
  const next: ListState = {
    pageOffset: state.pageOffset + SCAN_PAGE_SIZE,
    total: state.total + matched.length,
    items: [...state.items, ...pageItems(matched, query, state.total)],
  };
  return page.length < SCAN_PAGE_SIZE ? next : collectScanPage(input, next);
};

export const listApiScans = (store: HistoryStore, query: UiScanListQuery): UiScanListPage => {
  const repo = query.repo?.toLowerCase();
  const input: CollectInput = { store, query, repo };
  const state = collectScanPage(input, { pageOffset: 0, total: 0, items: [] });
  return { items: state.items, total: state.total };
};
