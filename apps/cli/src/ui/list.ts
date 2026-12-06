// The history store exposes paged scans but not a count or repository
// substring filter. Keep the list adaptation bounded to fixed pages and the
// requested slice.

import { basename } from "node:path";

import type { HistoryStore, ScanRecord } from "@codescan/history";

import type { UiScanListPage, UiScanListQuery } from "./dto.js";

const SCAN_PAGE_SIZE = 100;

const scanPages = function* (
  store: HistoryStore,
): Generator<readonly ScanRecord[]> {
  const cursor = { offset: 0 };
  for (;;) {
    const page = store.listScans({
      limit: SCAN_PAGE_SIZE,
      offset: cursor.offset,
    });
    if (page.length === 0) {
      return;
    }
    yield page;
    if (page.length < SCAN_PAGE_SIZE) {
      return;
    }
    cursor.offset += SCAN_PAGE_SIZE;
  }
};

const matchesQuery = (
  record: ScanRecord,
  query: UiScanListQuery,
  repo: string | undefined,
): boolean =>
  (query.status === undefined || record.status === query.status) &&
  (repo === undefined ||
    basename(record.targetDir).toLowerCase().includes(repo));

export const listApiScans = (
  store: HistoryStore,
  query: UiScanListQuery,
): UiScanListPage => {
  const page: { items: ScanRecord[]; total: number } = {
    items: [],
    total: 0,
  };
  const repo = query.repo?.toLowerCase();
  for (const batch of scanPages(store)) {
    for (const record of batch) {
      if (!matchesQuery(record, query, repo)) {
        continue;
      }
      if (page.total >= query.offset && page.items.length < query.limit) {
        page.items.push(record);
      }
      page.total += 1;
    }
  }
  return page;
};
