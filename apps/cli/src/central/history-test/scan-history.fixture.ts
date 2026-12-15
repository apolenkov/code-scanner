import type { PiCoverageSummary, PiReviewProvenance } from "@codescan/core";
import type { HistoryStore, ScanRecord } from "@codescan/history";
import { openHistory } from "@codescan/history";
import type { Mock } from "vitest";

import type { RequestFingerprint } from "../../preflight/request-fingerprint.js";
import { request } from "../../test-utils/async-fixture/central-history.fixture.js";
import { beginCentralRun, type RunHistorySummary } from "../run.js";

const LEGACY_V1_FINGERPRINT = "3b43e7f977287bfee67e4b6fb077ce1221bc4188abc9939fe79de0b723bd7468";

const piCoverage: PiCoverageSummary = {
  mode: "triage",
  threshold: 0.42,
  eligible: 1,
  selected: 1,
  checked: 1,
  notSelected: 0,
  errors: 0,
  technicalSkipped: 0,
  calls: 1,
};

const piProvenance: PiReviewProvenance = {
  providerId: "gateway",
  modelId: "pi-model",
  modelRevision: "unknown",
  routeFingerprint: "route-9f4e",
  detectorVersion: "pi@1",
  contractVersion: "pi-review-v1",
};

export const piHistorySummary = (): RunHistorySummary => ({
  durationMs: 12,
  usage: {
    piCalls: 1,
    piAttempts: 1,
    piTokens: { input: 7, output: 3 },
  },
  counts: {
    files: 1,
    findings: 0,
    flagged: 0,
    clean: 1,
    skipped: 0,
    errors: 0,
  },
  pi: { piCoverage, piProvenance },
  timings: { totalWallMs: 12, piCallMs: 3 },
});

export const writeCompletedSummaryScan = (path: string, summary: RunHistorySummary): void => {
  const run = beginCentralRun(openHistory(path), new AbortController(), "summary-scan");
  try {
    run.openScan({
      targetDir: "/repo",
      streams: ["pi"],
      configHash: "summary-fingerprint",
      reveal: false,
      total: 1,
      startedAt: 100,
      request: { ...request, streams: ["pi"] },
    });
    run.finish("completed", summary);
  } finally {
    run.close();
  }
};

export const legacyV1ScanRecord = (current: RequestFingerprint): ScanRecord => ({
  id: "legacy-v1-scan",
  targetDir: "/repo",
  headSha: "head",
  startedAt: 1,
  finishedAt: 2,
  status: "stopped-manual",
  streams: current.request.streams,
  configHash: LEGACY_V1_FINGERPRINT,
  reveal: false,
  progressDone: 1,
  progressTotal: 1,
  summary: null,
  request: current.request,
  progress: undefined,
  streamState: undefined,
});

type StoredResultsMock = Mock<() => Map<string, { findings: never[] }>>;

export const historyStoreWithStoredResults = (readStoredResults: StoredResultsMock): HistoryStore =>
  ({
    storedResultsForStream: readStoredResults,
  }) as unknown as HistoryStore;
