import type { HistoryStore, ScanRecord } from "@codescan/history";
import { describe, expect, it } from "vitest";

import { listApiScans } from "./list.js";

const scan = (id: string, status: ScanRecord["status"], targetDir: string): ScanRecord => ({
  id,
  targetDir,
  headSha: undefined,
  startedAt: 0,
  finishedAt: undefined,
  status,
  streams: [],
  configHash: "cfg",
  reveal: false,
  progressDone: 0,
  progressTotal: 0,
  summary: undefined,
  request: undefined,
  progress: undefined,
  streamState: undefined,
});

const storeOf = (records: readonly ScanRecord[]): HistoryStore =>
  ({
    listScans: (query: { readonly limit: number; readonly offset: number }) =>
      records.slice(query.offset, query.offset + query.limit),
  }) as unknown as HistoryStore;

describe("listApiScans", () => {
  it("filters pages by status and repo substring and slices the requested page", () => {
    const records = Array.from({ length: 230 }, (_, index) =>
      scan(
        `scan-${String(index)}`,
        index % 2 === 0 ? "completed" : "failed",
        index % 3 === 0 ? "/repo/Alpha" : "/repo/other",
      ),
    );
    const filtered = records.filter(
      (record) => record.status === "completed" && record.targetDir.toLowerCase().includes("alpha"),
    );
    const page = listApiScans(storeOf(records), {
      status: "completed",
      repo: "ALPHA",
      limit: 2,
      offset: 1,
    });
    expect(page).toEqual({
      items: filtered.slice(1, 3),
      total: filtered.length,
    });
  });
});
