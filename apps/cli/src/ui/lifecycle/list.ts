// The history store exposes paged scans but not a count or repository
// substring filter. Keep the list adaptation bounded to fixed pages and the
// requested slice.

import { basename } from "node:path";

import type { HistoryStore, ScanRecord } from "@codescan/history";

import type { UiScanListPage, UiScanListQuery } from "../cache-warning/dto.js";

const SCAN_PAGE_SIZE = 100;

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

const appendPageItems = (items: ScanRecord[], page: readonly ScanRecord[]): void => {
  page.forEach((item) => items.push(item));
};

export const listApiScans = (store: HistoryStore, query: UiScanListQuery): UiScanListPage => {
  const repo = query.repo?.toLowerCase();
  const items: ScanRecord[] = [];
  let total = 0;
  let pageOffset = 0;
  for (;;) {
    const page = store.listScans({ limit: SCAN_PAGE_SIZE, offset: pageOffset });
    if (page.length === 0) break;
    const matched = page.filter((record) => matchesQuery(record, query, repo));
    appendPageItems(items, pageItems(matched, query, total));
    total += matched.length;
    if (page.length < SCAN_PAGE_SIZE) break;
    pageOffset += SCAN_PAGE_SIZE;
  }
  return { items, total };
};
