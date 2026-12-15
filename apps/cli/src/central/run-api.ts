// Mode-aware CentralRun callbacks over a lease session: scan-mode calls
// land on the scan row, stream-mode calls on the run row; every callback
// fences on the lease before touching the store.

import type { DetectorId } from "@codescan/core";
import { OSS_TOOLS } from "@codescan/core";
import type { ScanFinishStatus } from "@codescan/history";

import type { CentralRunSession } from "./lease.js";
import { CENTRAL_HISTORY_LABEL, CentralHistoryError, OWNERSHIP_LOST } from "./lease.js";
import type { CentralRun, RunHistorySummary } from "./run.js";
import { onProgress } from "./run-progress.js";

const OSS_STREAM_KEYS = new Set(OSS_TOOLS.map((tool) => `oss:${tool}`));

const coverageDetectorId = (streamKey: DetectorId): DetectorId =>
  OSS_STREAM_KEYS.has(streamKey) ? "oss" : streamKey;

const usageDetail = (summary: RunHistorySummary | undefined) =>
  summary === undefined ? {} : { detail: { usage: summary.usage } };

const scanRunUsageDetail = (summary: RunHistorySummary | undefined) =>
  summary === undefined ? {} : { runDetail: { usage: summary.usage } };

const assertNoOpenRun = (session: CentralRunSession, kind: string): void => {
  if (session.readState().runId !== undefined) {
    throw new Error(`${CENTRAL_HISTORY_LABEL} ${kind} is already open`);
  }
};

const openScan =
  (session: CentralRunSession): CentralRun["openScan"] =>
  (input) => {
    const { assertOwned, store, scanId, owner } = session;
    assertOwned();
    assertNoOpenRun(session, "scan");
    const runId = store.openScan({ ...input, id: scanId }, owner);
    session.updateState((state) => ({ ...state, runId, mode: "scan" }));
    return runId;
  };

const resumeScan =
  (session: CentralRunSession): CentralRun["resumeScan"] =>
  (input = {}) => {
    const { assertOwned, store, scanId, owner } = session;
    assertOwned();
    assertNoOpenRun(session, "scan");
    const runId = store.resumeScan(scanId, { ...input, owner });
    session.updateState((state) => ({ ...state, runId, mode: "scan" }));
    return runId;
  };

const openStreamRun =
  (session: CentralRunSession): CentralRun["openStreamRun"] =>
  (input) => {
    const { assertOwned, store, scanId, owner } = session;
    assertOwned();
    assertNoOpenRun(session, "stream run");
    const runId = store.openStreamRun(scanId, input.streamKey, input.detectorFp, input.inputFp, {
      owner,
      ...(input.startedAt === undefined ? {} : { startedAt: input.startedAt }),
      ...(input.doneAtStart === undefined ? {} : { doneAtStart: input.doneAtStart }),
    });
    session.updateState((state) => ({
      ...state,
      runId,
      mode: "stream",
      streamKey: input.streamKey,
    }));
    return runId;
  };

const mergeStreamSkipped =
  (session: CentralRunSession): CentralRun["mergeStreamSkipped"] =>
  (detectorId, paths) => {
    const { assertOwned, store, scanId, owner, runId } = session;
    assertOwned();
    runId();
    const state = session.readState();
    const streamKey = state.streamKey;
    if (
      state.mode !== "stream" ||
      streamKey === undefined ||
      (detectorId !== streamKey && detectorId !== coverageDetectorId(streamKey))
    ) {
      throw new Error(`${CENTRAL_HISTORY_LABEL} stream run is not open`);
    }
    store.mergeStreamSkipped(scanId, coverageDetectorId(streamKey), paths, owner);
  };

const onGroupCompleted =
  (session: CentralRunSession): CentralRun["onGroupCompleted"] =>
  (group) => {
    const { assertOwned, store, scanId, owner, runId } = session;
    assertOwned();
    store.recordGroup(scanId, group, { owner, runId: runId() });
  };

const onReadPhaseVerdicts =
  (session: CentralRunSession): CentralRun["onReadPhaseVerdicts"] =>
  (files) => {
    const { assertOwned, store, scanId, owner } = session;
    assertOwned();
    store.recordReadVerdicts(scanId, files, { owner });
  };

const recordManifest =
  (session: CentralRunSession): CentralRun["recordManifest"] =>
  (entries) => {
    const { assertOwned, store, scanId, owner } = session;
    assertOwned();
    store.recordManifest(scanId, entries, owner);
  };

const recordManifestHashes =
  (session: CentralRunSession): CentralRun["recordManifestHashes"] =>
  (hashes) => {
    const { assertOwned, store, scanId, owner } = session;
    assertOwned();
    store.recordManifestHashes(scanId, hashes, owner);
  };

const failOwnership = (session: CentralRunSession): never => {
  session.updateState((state) => ({ ...state, failure: true }));
  throw new CentralHistoryError(OWNERSHIP_LOST);
};

interface FinishStreamInput {
  readonly activeRunId: number;
  readonly status: ScanFinishStatus;
  readonly summary: RunHistorySummary | undefined;
}

const finishStreamRun = (
  session: CentralRunSession,
  { activeRunId, status, summary }: FinishStreamInput,
): void => {
  const streamKey = session.readState().streamKey;
  if (streamKey === undefined) {
    throw new Error(`${CENTRAL_HISTORY_LABEL} stream key is missing`);
  }
  const finished = session.store.finishScanRun(activeRunId, {
    status,
    owner: session.owner,
    ...usageDetail(summary),
    ...(status === "completed" ? { markStream: coverageDetectorId(streamKey) } : {}),
  });
  if (!finished) failOwnership(session);
};

const finish =
  (session: CentralRunSession): CentralRun["finish"] =>
  (status, summary) => {
    const { assertOwned, store, scanId, owner, runId } = session;
    assertOwned();
    const activeRunId = runId();
    if (session.readState().mode === "stream") {
      finishStreamRun(session, { activeRunId, status, summary });
      return;
    }
    const finished = store.finishScan(scanId, status, summary, Date.now(), {
      owner,
      ...scanRunUsageDetail(summary),
    });
    if (!finished) failOwnership(session);
  };

const close =
  (session: CentralRunSession): CentralRun["close"] =>
  (): void => {
    if (session.readState().closed) return;
    session.updateState((state) => ({ ...state, closed: true }));
    clearInterval(session.timer);
    try {
      session.store.releaseRun(session.owner);
    } finally {
      session.store.close();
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
