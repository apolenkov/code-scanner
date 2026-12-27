// History-to-API DTO mapping and read filtering. The UI server consumes
// this narrow port; database storage types stay behind this adapter.

import { basename } from "node:path";

import type { DetectorId, Finding } from "@codescan/core";
import type {
  HistoryFileRow,
  HistoryScanStatus,
  HistoryStore,
  ScanRecord,
  ScanRunRecord,
} from "@codescan/history";

import { applyJudgmentOverlay, historicJevFingerprint } from "../../judge/judge-overlay.js";
import type {
  ApiScanCounts,
  ApiScanDetail,
  ApiScanRun,
  ApiScanSummary,
  ApiStreamCoverage,
  UiReadStore,
} from "../contract/dto.js";
import { isOssStreamKey } from "../contract/dto.js";
import { scanAssessment } from "../gates/assessment.js";
import type { FilesQuery, FindingsQuery } from "../requests/api.js";
import { checkedByAllFromFiles, countsFromRows } from "./read-coverage.js";

/** @testOnly Coverage contract. */
export { coverageFromFiles } from "./read-coverage.js";
import { reconcileProgress, snapshotActiveJob } from "../export/foreign-run.js";
import type { RunManager } from "../run-manager/run-operations.js";
import { listApiScans } from "./list.js";
import {
  cacheWarningFromSummary,
  isSafeDetectorId,
  piEvidenceFromSummary,
  requestFromSnapshot,
  usageFromSummary,
} from "./read-snapshot.js";
import { coveredFiles } from "./read-tools.js";

// ── Mappers and filters ──

const repoNameOf = (targetDir: string): string => basename(targetDir);

const stopReasonOf = (status: HistoryScanStatus): Pick<ApiScanSummary, "stopReason"> => {
  if (status === "stopped-manual") return { stopReason: "manual" };
  if (status === "stopped-deadline") return { stopReason: "deadline" };
  return {};
};

export interface ScanSummaryOptions {
  readonly interrupted?: boolean | undefined;
  readonly coverage?: Readonly<Record<string, ApiStreamCoverage>> | undefined;
}

export const toApiScanSummary = (
  record: ScanRecord,
  counts: ApiScanCounts,
  options: ScanSummaryOptions = {},
): ApiScanSummary => ({
  id: record.id,
  targetDir: record.targetDir,
  repoName: repoNameOf(record.targetDir),
  ...(record.headSha === undefined ? {} : { head: record.headSha }),
  startedAt: record.startedAt,
  ...(record.finishedAt === undefined ? {} : { finishedAt: record.finishedAt }),
  status: record.status,
  ...stopReasonOf(record.status),
  ...(options.interrupted === true ? { interrupted: true } : {}),
  streams: [...record.streams],
  progress: { done: record.progressDone, total: record.progressTotal },
  counts,
  ...(options.coverage === undefined ? {} : { coverage: options.coverage }),
});

/** A row marked running with no live lease is crash residue: the lock
 * outlives a run, so its absence or staleness means the writer is dead.
 * Read-only observation — recovery happens on resume, not here. */
export const scanInterrupted = (
  store: Pick<UiReadStore, "lockState">,
  record: ScanRecord,
): boolean => record.status === "running" && store.lockState(record.id)?.live !== true;

export { toApiFileRow } from "./read-tools.js";

const scanRunDto = (run: ScanRunRecord): ApiScanRun => {
  const key = run.streamKey;
  // An oss tool-subset key is `oss:` + one OssTool — checked through the
  // shared contract gate, not a literal list.
  const ossToolRun = isOssStreamKey(key);
  // detectorId survives only a canonical streamKey — a bare stream id, or
  // an oss tool-subset key (detector "oss"). A malformed key like
  // "corpcheck:garbage" must not launder into a valid-looking id.
  const detectorId = ossToolRun ? "oss" : key;
  return {
    runId: run.id,
    kind: run.kind,
    ...(run.kind === "stream" && isSafeDetectorId(detectorId) ? { detectorId } : {}),
    ...(ossToolRun ? { streamKey: key } : {}),
    status: run.status,
    startedAt: run.startedAt,
    ...(run.finishedAt === undefined ? {} : { finishedAt: run.finishedAt }),
  };
};

const runDtos = (runs: readonly ScanRunRecord[]): readonly ApiScanRun[] => runs.map(scanRunDto);

const addedStreamsFrom = (
  runs: readonly ApiScanRun[],
): readonly { detectorId: DetectorId; at: number }[] =>
  runs.flatMap((run) =>
    run.kind === "stream" && run.detectorId !== undefined
      ? [{ detectorId: run.detectorId, at: run.startedAt }]
      : [],
  );

const activeJobOf = (
  runManager: RunManager | undefined,
  record: ScanRecord,
  { interrupted, files }: Pick<ScanDetailParts, "interrupted" | "files">,
): ApiScanDetail["activeJob"] => {
  const local = runManager?.progress(record.id);
  if (local !== undefined) return local;
  const snapshot = snapshotActiveJob(record, interrupted, Date.now());
  return snapshot === undefined ? null : reconcileProgress(snapshot, files);
};

interface ScanDetailParts {
  readonly files: readonly HistoryFileRow[];
  readonly rawRuns: readonly ScanRunRecord[];
  readonly runs: readonly ApiScanRun[];
  readonly counts: ApiScanCounts;
  readonly interrupted: boolean;
  readonly activeJob: ApiScanDetail["activeJob"];
  readonly checkedByAll: number;
}

const detailPartsOf = (
  store: UiReadStore,
  runManager: RunManager | undefined,
  record: ScanRecord,
): ScanDetailParts => {
  const rawRuns = store.scanRuns(record.id);
  const files = coveredFiles(store, record, rawRuns);
  const findings = store.consolidatedFindings(record.id);
  const counts = countsFromRows(findings, files);
  const runs = runDtos(rawRuns);
  const interrupted = scanInterrupted(store, record);
  const activeJob = activeJobOf(runManager, record, { interrupted, files });
  return {
    files,
    rawRuns,
    runs,
    counts,
    interrupted,
    activeJob,
    checkedByAll: checkedByAllFromFiles(
      files,
      { streams: record.streams, runs: rawRuns },
      activeJob?.perStream,
    ),
  };
};

/** ApiScanDetail = summary + coverage/usage/request/runs/activeJob. */
export const buildScanDetail = (
  store: UiReadStore,
  runManager: RunManager | undefined,
  record: ScanRecord,
): ApiScanDetail => {
  const parts = detailPartsOf(store, runManager, record);
  const { activeJob, checkedByAll } = parts;
  return {
    ...cacheWarningFromSummary(record.summary),
    ...toApiScanSummary(record, parts.counts, { interrupted: parts.interrupted }),
    ...scanAssessment({ store, manager: runManager, record, ...parts }),
    checkedByAll,
    usage: usageFromSummary(record.summary),
    ...piEvidenceFromSummary(record.summary),
    configHash: record.configHash,
    reveal: record.reveal,
    request: requestFromSnapshot(record.request),
    addedStreams: addedStreamsFrom(parts.runs),
    runs: parts.runs,
    activeJob: activeJob === null ? null : { ...activeJob, checkedByAll },
    staleFindings: store.staleFindingsCount(record.id),
  };
};

const matchesQ = (finding: Finding, q: string): boolean => {
  const needle = q.toLowerCase();
  return (
    finding.paths.some((path) => path.toLowerCase().includes(needle)) ||
    finding.excerpt.toLowerCase().includes(needle) ||
    finding.kind.toLowerCase().includes(needle)
  );
};

export const filterApiFindings = (
  items: readonly Finding[],
  f: Pick<FindingsQuery, "kind" | "detector" | "severity" | "q">,
): readonly Finding[] =>
  items.filter(
    (item) =>
      (f.kind === undefined || item.kind === f.kind) &&
      (f.severity === undefined || item.severity === f.severity) &&
      (f.detector === undefined || item.detectors.includes(f.detector)) &&
      (f.q === undefined || matchesQ(item, f.q)),
  );

const dirOf = (path: string): string => {
  // A history row can carry a platform separator: cut at the last of either.
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut <= 0 ? "" : path.slice(0, cut);
};

export const filterApiFiles = <T extends HistoryFileRow>(
  rows: readonly T[],
  f: Pick<FilesQuery, "verdict" | "directory">,
): readonly T[] =>
  rows.filter(
    (row) =>
      (f.verdict === undefined || row.verdict === f.verdict) &&
      (f.directory === undefined || dirOf(row.path) === f.directory),
  );

const consolidatedJudgedFindings = (
  store: HistoryStore,
  scanId: string,
  files = store.consolidatedFiles(scanId),
): readonly Finding[] => {
  const record = store.getScan(scanId);
  const judgeFp =
    record?.request?.judge === "jev" && record.request.detectors.includes(historicJevFingerprint())
      ? historicJevFingerprint()
      : undefined;
  return applyJudgmentOverlay(store.consolidatedFindings(scanId), {
    files,
    judgments: store.judgments(scanId),
    expectedJudgeFp: judgeFp,
  });
};

const cardFor =
  (store: HistoryStore): UiReadStore["scanCard"] =>
  (record, manager) => {
    // One consolidated-files load feeds judged findings, counts and
    // coverage together — the list path must not re-read rows per scan.
    const rawRuns = store.scanRuns(record.id);
    const files = coveredFiles(store, record, rawRuns);
    const interrupted = scanInterrupted(store, record);
    const activeJob = activeJobOf(manager, record, { interrupted, files });
    const { coverage, outcome } = scanAssessment({
      store,
      manager,
      record,
      files,
      rawRuns,
      interrupted,
      activeJob,
    });
    return {
      interrupted,
      outcome,
      counts: countsFromRows(consolidatedJudgedFindings(store, record.id, files), files),
      coverage,
    };
  };

/** HistoryStore returns pages but has no repo-substring/count query; the
 * list adapter fills that part of the contract. */
export const uiReadStoreFrom = (store: HistoryStore): UiReadStore => ({
  listScans: (query) => listApiScans(store, query),
  getScan: (scanId) => store.getScan(scanId),
  consolidatedFindings: (scanId) => consolidatedJudgedFindings(store, scanId),
  consolidatedFiles: (scanId) => store.consolidatedFiles(scanId),
  completedKeys: (scanId) => store.completedKeys(scanId),
  scanCounts: (scanId) => {
    const files = store.consolidatedFiles(scanId);
    return countsFromRows(consolidatedJudgedFindings(store, scanId, files), files);
  },
  scanCard: cardFor(store),
  scanRuns: (scanId) => store.scanRuns(scanId),
  staleFindingsCount: (scanId) => store.staleFindingsCount(scanId),
  lockState: (scanId) => store.lockState(scanId),
  manifestSize: (scanId) => store.manifestSize(scanId),
  manifest: (scanId) => store.manifest(scanId),
  manifestEntry: (scanId, path) => store.manifestEntry(scanId, path),
});
