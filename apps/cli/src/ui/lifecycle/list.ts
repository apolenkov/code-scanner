// The history store exposes paged scans but not a count or repository
// substring filter. Keep the list adaptation bounded to fixed pages and the
// requested slice.

import { basename } from "node:path";

import type { HistoryStore, ScanRecord } from "@codescan/history";

import type { UiScanListPage, UiScanListQuery } from "../cache-warning/dto.js";

const SCAN_PAGE_SIZE = 100;

const allScans = (store: HistoryStore, offset = 0): readonly ScanRecord[] => {
  const page = store.listScans({ limit: SCAN_PAGE_SIZE, offset });
  if (page.length === 0) return [];
  const rest = page.length < SCAN_PAGE_SIZE ? [] : allScans(store, offset + SCAN_PAGE_SIZE);
  return [...page, ...rest];
};

const matchesQuery = (
  record: ScanRecord,
  query: UiScanListQuery,
  repo: string | undefined,
): boolean =>
  (query.status === undefined || record.status === query.status) &&
  (repo === undefined || basename(record.targetDir).toLowerCase().includes(repo));

export const listApiScans = (store: HistoryStore, query: UiScanListQuery): UiScanListPage => {
  const repo = query.repo?.toLowerCase();
  const matched = allScans(store).filter((record) => matchesQuery(record, query, repo));
  return {
    items: matched.slice(query.offset, query.offset + query.limit),
    total: matched.length,
  };
};
