import { openHistory } from "@codescan/history";
import { expect } from "vitest";

import { completedGroup, request } from "../../test-utils/async-fixture/central-history.fixture.js";
import { beginCentralRun, type RunHistorySummary } from "../run.js";

const STREAM_SCAN_ID = "stream-scan";
const STOPPED_SCAN_ID = "stopped-oss-stream";
const STOPPED_STATUS = "stopped-manual";
const GITLEAKS_STREAM = "oss:gitleaks";
const INPUT_TOKENS_PER_CALL = 10;
const ADDED_PI_CALLS = 7;

export type StreamRunSummaryFactory = (piCalls: number) => RunHistorySummary;

export const streamRunSummary: StreamRunSummaryFactory = (piCalls) => ({
  durationMs: 1,
  usage: {
    piCalls,
    piAttempts: piCalls,
    piTokens: { input: piCalls * INPUT_TOKENS_PER_CALL, output: piCalls },
  },
  counts: {
    files: 1,
    findings: 1,
    flagged: 1,
    clean: 0,
    skipped: 0,
    errors: 0,
  },
});

export const recordInitialStreamScan = (path: string, summary: StreamRunSummaryFactory): void => {
  const initial = beginCentralRun(openHistory(path), new AbortController(), STREAM_SCAN_ID);
  try {
    initial.openScan({
      targetDir: "/repo",
      streams: ["oss"],
      configHash: "stream-fingerprint",
      reveal: false,
      total: 0,
      startedAt: 100,
      request,
    });
    initial.onGroupCompleted(completedGroup("masked test value"));
    initial.finish("completed", summary(0));
  } finally {
    initial.close();
  }
};

export const addCompletedAgwStream = (path: string, summary: StreamRunSummaryFactory): number => {
  const added = beginCentralRun(openHistory(path), new AbortController(), STREAM_SCAN_ID);
  try {
    const completedRunId = added.openStreamRun({
      streamKey: "agw",
      detectorFp: "agw@1.0.0",
      inputFp: "agw-input-fingerprint",
      startedAt: 200,
    });
    added.mergeStreamSkipped("agw", ["src/a.ts"]);
    added.finish("completed", summary(ADDED_PI_CALLS));
    return completedRunId;
  } finally {
    added.close();
  }
};

export const stopPiStreamRun = (path: string): void => {
  const stopped = beginCentralRun(openHistory(path), new AbortController(), STREAM_SCAN_ID);
  try {
    stopped.openStreamRun({
      streamKey: "pi",
      detectorFp: "pi@1.0.0",
      inputFp: "pi-input-fingerprint",
      startedAt: 300,
    });
    stopped.finish(STOPPED_STATUS, undefined);
  } finally {
    stopped.close();
  }
};

export const expectCompletedStreamHistory = (
  path: string,
  summary: StreamRunSummaryFactory,
  completedRunId: number,
): void => {
  const reader = openHistory(path);
  try {
    expect(reader.getScan(STREAM_SCAN_ID)).toMatchObject({
      status: "completed",
      streams: ["oss", "agw"],
      summary: { usage: summary(ADDED_PI_CALLS).usage },
    });
    expect(reader.files(STREAM_SCAN_ID)[0]?.streams.get("agw")).toBe("skipped");
    expect(reader.scanRuns(STREAM_SCAN_ID)).toMatchObject([
      { kind: "scan", status: "completed" },
      {
        id: completedRunId,
        kind: "stream",
        status: "completed",
        detail: { usage: summary(ADDED_PI_CALLS).usage },
      },
      { kind: "stream", status: STOPPED_STATUS },
    ]);
  } finally {
    reader.close();
  }
};

export type StreamKeyCase =
  | { readonly streamKey: "oss:fio"; readonly coverage: "oss" }
  | { readonly streamKey: typeof GITLEAKS_STREAM; readonly coverage: "oss" }
  | { readonly streamKey: "oss:future"; readonly coverage: "oss:future" }
  | { readonly streamKey: "agw"; readonly coverage: "agw" }
  | { readonly streamKey: "custom-http"; readonly coverage: "custom-http" };

export const streamKeyCases: readonly StreamKeyCase[] = [
  { streamKey: "oss:fio", coverage: "oss" },
  { streamKey: GITLEAKS_STREAM, coverage: "oss" },
  { streamKey: "oss:future", coverage: "oss:future" },
  { streamKey: "agw", coverage: "agw" },
  { streamKey: "custom-http", coverage: "custom-http" },
];

export const startStreamKeyScan = (
  path: string,
  scanId: string,
  withExistingFile: boolean,
): void => {
  const run = beginCentralRun(openHistory(path), new AbortController(), scanId);
  try {
    run.openScan({
      targetDir: "/repo",
      streams: [],
      configHash: "stream-key-fingerprint",
      reveal: false,
      total: 0,
      startedAt: 100,
      request: { ...request, streams: [] },
    });
    if (withExistingFile) {
      run.onGroupCompleted(completedGroup("masked existing finding"));
    }
    run.finish("completed", undefined);
  } finally {
    run.close();
  }
};

export const completeStreamKeyRun = (path: string, scanId: string, item: StreamKeyCase): number => {
  const streamRun = beginCentralRun(openHistory(path), new AbortController(), scanId);
  try {
    const runId = streamRun.openStreamRun({
      streamKey: item.streamKey,
      detectorFp: `${item.streamKey}@1.0.0`,
      inputFp: `${item.streamKey}-input`,
      startedAt: 200,
    });
    if (item.streamKey === "oss:fio") {
      streamRun.mergeStreamSkipped("oss", ["src/a.ts"]);
    }
    streamRun.finish("completed", undefined);
    return runId;
  } finally {
    streamRun.close();
  }
};

interface StoredStreamKeyExpectation {
  readonly path: string;
  readonly scanId: string;
  readonly item: StreamKeyCase;
  readonly runId: number;
}

export const expectStoredStreamKey = ({
  path,
  scanId,
  item,
  runId,
}: StoredStreamKeyExpectation): void => {
  const reader = openHistory(path);
  try {
    expect(reader.getScan(scanId)?.streams).toEqual([item.coverage]);
    expect(reader.scanRuns(scanId)[1]).toMatchObject({
      id: runId,
      kind: "stream",
      streamKey: item.streamKey,
      status: "completed",
    });
    if (item.streamKey === "oss:fio") {
      expect(reader.files(scanId)[0]?.streams.get("oss")).toBe("skipped");
    }
  } finally {
    reader.close();
  }
};

export const startStoppedOssStream = (path: string): void => {
  startStreamKeyScan(path, STOPPED_SCAN_ID, false);
  const stopped = beginCentralRun(openHistory(path), new AbortController(), STOPPED_SCAN_ID);
  try {
    stopped.openStreamRun({
      streamKey: GITLEAKS_STREAM,
      detectorFp: "gitleaks@1.0.0",
      inputFp: "gitleaks-input",
      startedAt: 300,
    });
    stopped.finish(STOPPED_STATUS, undefined);
  } finally {
    stopped.close();
  }
};

export const expectStoppedOssStream = (path: string): void => {
  const reader = openHistory(path);
  try {
    expect(reader.getScan(STOPPED_SCAN_ID)?.streams).toEqual([]);
    expect(reader.scanRuns(STOPPED_SCAN_ID)[1]).toMatchObject({
      kind: "stream",
      streamKey: GITLEAKS_STREAM,
      status: STOPPED_STATUS,
    });
  } finally {
    reader.close();
  }
};
