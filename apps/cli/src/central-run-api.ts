// Mode-aware CentralRun callbacks over a lease session: scan-mode calls
// land on the scan row, stream-mode calls on the run row; every callback
// fences on the lease before touching the store.

import type { DetectorId } from "@codescan/core";
import { OSS_TOOLS } from "@codescan/core";
import type { ScanFinishStatus } from "@codescan/history";

import type { CentralRunSession } from "./central-lease.js";
import {
  CENTRAL_HISTORY_LABEL,
  CentralHistoryError,
  OWNERSHIP_LOST,
} from "./central-lease.js";
import type { CentralRun, RunHistorySummary } from "./central-run.js";
import { onProgress } from "./central-run-progress.js";

const OSS_STREAM_KEYS = new Set(OSS_TOOLS.map((tool) => `oss:${tool}`));

const coverageDetectorId = (streamKey: DetectorId): DetectorId =>
  OSS_STREAM_KEYS.has(streamKey) ? "oss" : streamKey;

const usageDetail = (summary: RunHistorySummary | undefined) =>
  summary === undefined ? {} : { detail: { usage: summary.usage } };

const scanRunUsageDetail = (summary: RunHistorySummary | undefined) =>
  summary === undefined ? {} : { runDetail: { usage: summary.usage } };

const openScan =
  ({
    assertOwned,
    state,
    store,
    scanId,
    owner,
  }: CentralRunSession): CentralRun["openScan"] =>
  (input) => {
    assertOwned();
    if (state.runId !== undefined) {
      throw new Error(`${CENTRAL_HISTORY_LABEL} scan is already open`);
    }
    state.runId = store.openScan({ ...input, id: scanId }, owner);
    state.mode = "scan";
    return state.runId;
  };

const resumeScan =
  ({
    assertOwned,
    state,
    store,
    scanId,
    owner,
  }: CentralRunSession): CentralRun["resumeScan"] =>
  (input = {}) => {
    assertOwned();
    if (state.runId !== undefined) {
      throw new Error(`${CENTRAL_HISTORY_LABEL} scan is already open`);
    }
    state.runId = store.resumeScan(scanId, { ...input, owner });
    state.mode = "scan";
    return state.runId;
  };

const openStreamRun =
  ({
    assertOwned,
    state,
    store,
    scanId,
    owner,
  }: CentralRunSession): CentralRun["openStreamRun"] =>
  (input) => {
    assertOwned();
    if (state.runId !== undefined) {
      throw new Error(`${CENTRAL_HISTORY_LABEL} stream run is already open`);
    }
    state.runId = store.openStreamRun(
      scanId,
      input.streamKey,
      input.detectorFp,
      input.inputFp,
      {
        owner,
        ...(input.startedAt === undefined
          ? {}
          : { startedAt: input.startedAt }),
        ...(input.doneAtStart === undefined
          ? {}
          : { doneAtStart: input.doneAtStart }),
      },
    );
    state.mode = "stream";
    state.streamKey = input.streamKey;
    return state.runId;
  };

const mergeStreamSkipped =
  ({
    assertOwned,
    state,
    store,
    scanId,
    owner,
    runId,
  }: CentralRunSession): CentralRun["mergeStreamSkipped"] =>
  (detectorId, paths) => {
    assertOwned();
    runId();
    const streamKey = state.streamKey;
    if (
      state.mode !== "stream" ||
      streamKey === undefined ||
      (detectorId !== streamKey && detectorId !== coverageDetectorId(streamKey))
    ) {
      throw new Error(`${CENTRAL_HISTORY_LABEL} stream run is not open`);
    }
    store.mergeStreamSkipped(
      scanId,
      coverageDetectorId(streamKey),
      paths,
      owner,
    );
  };

const onGroupCompleted =
  ({
    assertOwned,
    store,
    scanId,
    owner,
    runId,
  }: CentralRunSession): CentralRun["onGroupCompleted"] =>
  (group) => {
    assertOwned();
    store.recordGroup(scanId, group, { owner, runId: runId() });
  };

const onReadPhaseVerdicts =
  ({
    assertOwned,
    store,
    scanId,
    owner,
  }: CentralRunSession): CentralRun["onReadPhaseVerdicts"] =>
  (files) => {
    assertOwned();
    store.recordReadVerdicts(scanId, files, { owner });
  };

const recordManifest =
  ({
    assertOwned,
    store,
    scanId,
    owner,
  }: CentralRunSession): CentralRun["recordManifest"] =>
  (entries) => {
    assertOwned();
    store.recordManifest(scanId, entries, owner);
  };

const recordManifestHashes =
  ({
    assertOwned,
    store,
    scanId,
    owner,
  }: CentralRunSession): CentralRun["recordManifestHashes"] =>
  (hashes) => {
    assertOwned();
    store.recordManifestHashes(scanId, hashes, owner);
  };

const finishStreamRun = (
  { state, store, owner }: CentralRunSession,
  activeRunId: number,
  status: ScanFinishStatus,
  summary: RunHistorySummary | undefined,
): void => {
  const streamKey = state.streamKey;
  if (streamKey === undefined) {
    throw new Error(`${CENTRAL_HISTORY_LABEL} stream key is missing`);
  }
  if (
    !store.finishScanRun(activeRunId, {
      status,
      owner,
      ...usageDetail(summary),
      ...(status === "completed"
        ? { markStream: coverageDetectorId(streamKey) }
        : {}),
    })
  ) {
    state.failure = true;
    throw new CentralHistoryError(OWNERSHIP_LOST);
  }
};

const finish =
  (session: CentralRunSession): CentralRun["finish"] =>
  (status, summary) => {
    const { assertOwned, state, store, scanId, owner, runId } = session;
    assertOwned();
    const activeRunId = runId();
    if (state.mode === "stream") {
      finishStreamRun(session, activeRunId, status, summary);
      return;
    }
    if (
      !store.finishScan(scanId, status, summary, Date.now(), {
        owner,
        ...scanRunUsageDetail(summary),
      })
    ) {
      state.failure = true;
      throw new CentralHistoryError(OWNERSHIP_LOST);
    }
  };

const close =
  ({ state, timer, store, owner }: CentralRunSession): CentralRun["close"] =>
  (): void => {
    if (state.closed) return;
    state.closed = true;
    clearInterval(timer);
    try {
      store.releaseRun(owner);
    } finally {
      store.close();
    }
  };

/** Assembles the public CentralRun callbacks over a lease session. */
export const centralRunApi = (session: CentralRunSession): CentralRun => ({
  recordCachePermissionsWarning: () => {
    session.store.recordCachePermissionsWarning(session.scanId, session.owner);
  },
  scanId: session.scanId,
  owner: session.owner,
  assertOwned: session.assertOwned,
  openScan: openScan(session),
  resumeScan: resumeScan(session),
  openStreamRun: openStreamRun(session),
  mergeStreamSkipped: mergeStreamSkipped(session),
  onProgress: onProgress(session),
  onGroupCompleted: onGroupCompleted(session),
  onReadPhaseVerdicts: onReadPhaseVerdicts(session),
  recordManifest: recordManifest(session),
  recordManifestHashes: recordManifestHashes(session),
  finish: finish(session),
  close: close(session),
});
