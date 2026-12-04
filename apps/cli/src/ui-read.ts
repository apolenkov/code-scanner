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

import {
  applyJudgmentOverlay,
  historicJevFingerprint,
} from "./judge-overlay.js";
import type { FilesQuery, FindingsQuery } from "./ui-api.js";
import type {
  ApiScanCounts,
  ApiScanDetail,
  ApiScanRun,
  ApiScanSummary,
  ApiStreamCoverage,
  UiReadStore,
} from "./ui-dto.js";
import { isOssStreamKey } from "./ui-dto.js";
import { gatesForScan } from "./ui-gates.js";
import {
  checkedByAllFromFiles,
  countsFromRows,
  coverageFromFiles,
} from "./ui-read-coverage.js";

export { coverageFromFiles };
import { snapshotActiveJob } from "./ui-foreign-run.js";
import { listApiScans } from "./ui-list.js";
import {
  cacheWarningFromSummary,
  isSafeDetectorId,
  piEvidenceFromSummary,
  requestFromSnapshot,
  usageFromSummary,
} from "./ui-read-snapshot.js";
import type { RunManager } from "./ui-run-operations.js";

// ── Mappers and filters ──

const repoNameOf = (targetDir: string): string => basename(targetDir);

const stopReasonOf = (
  status: HistoryScanStatus,
): Pick<ApiScanSummary, "stopReason"> =>
  status === "stopped-manual"
    ? { stopReason: "manual" }
    : status === "stopped-deadline"
      ? { stopReason: "deadline" }
      : {};

export const toApiScanSummary = (
  record: ScanRecord,
  counts: ApiScanCounts,
  interrupted?: boolean,
  coverage?: Readonly<Record<string, ApiStreamCoverage>>,
): ApiScanSummary => ({
  id: record.id,
  targetDir: record.targetDir,
  repoName: repoNameOf(record.targetDir),
  ...(record.headSha === undefined ? {} : { head: record.headSha }),
  startedAt: record.startedAt,
  ...(record.finishedAt === undefined ? {} : { finishedAt: record.finishedAt }),
  status: record.status,
  ...stopReasonOf(record.status),
  ...(interrupted === true ? { interrupted: true } : {}),
  streams: [...record.streams],
  progress: { done: record.progressDone, total: record.progressTotal },
  counts,
  ...(coverage === undefined ? {} : { coverage }),
});

/** A row marked running with no live lease is crash residue: the lock
 * outlives a run, so its absence or staleness means the writer is dead.
 * Read-only observation — recovery happens on resume, not here. */
export const scanInterrupted = (
  store: UiReadStore,
  record: ScanRecord,
): boolean =>
  record.status === "running" && store.lockState(record.id)?.live !== true;

export { selectedOssTools, toApiFileRow } from "./ui-read-tools.js";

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
    ...(run.kind === "stream" && isSafeDetectorId(detectorId)
      ? { detectorId }
      : {}),
    ...(ossToolRun ? { streamKey: key } : {}),
    status: run.status,
    startedAt: run.startedAt,
    ...(run.finishedAt === undefined ? {} : { finishedAt: run.finishedAt }),
  };
};

const runDtos = (runs: readonly ScanRunRecord[]): readonly ApiScanRun[] =>
  runs.map(scanRunDto);

const addedStreamsFrom = (
  runs: readonly ApiScanRun[],
): readonly { detectorId: DetectorId; at: number }[] =>
  runs.flatMap((run) =>
    run.kind === "stream" && run.detectorId !== undefined
      ? [{ detectorId: run.detectorId, at: run.startedAt }]
      : [],
  );

const coverageForRecord = (
  record: ScanRecord,
  files: readonly HistoryFileRow[],
): Readonly<Record<string, ApiStreamCoverage>> => {
  const coverage = coverageFromFiles(files);
  const out = Object.create(null) as Record<string, ApiStreamCoverage>;
  for (const stream of record.streams) {
    out[stream] = coverage[stream] ?? {
      checked: 0,
      skipped: 0,
      errors: 0,
    };
  }
  return out;
};

/** ApiScanDetail = summary + coverage/usage/request/runs/activeJob. */
export const buildScanDetail = (
  store: UiReadStore,
  runManager: RunManager | undefined,
  record: ScanRecord,
): ApiScanDetail => {
  const files = store.consolidatedFiles(record.id);
  const findings = store.consolidatedFindings(record.id);
  const counts = countsFromRows(findings, files);
  const rawRuns = store.scanRuns(record.id);
  const runs = runDtos(rawRuns);
  const interrupted = scanInterrupted(store, record);
  const activeJob =
    runManager?.progress(record.id) ??
    snapshotActiveJob(record, interrupted, Date.now()) ??
    null;
  const checkedByAll = checkedByAllFromFiles(
    files,
    record.streams,
    activeJob?.perStream,
  );
  return {
    ...cacheWarningFromSummary(record.summary),
    ...toApiScanSummary(record, counts, interrupted),
    coverage: coverageForRecord(record, files),
    checkedByAll,
    usage: usageFromSummary(record.summary),
    ...piEvidenceFromSummary(record.summary),
    configHash: record.configHash,
    reveal: record.reveal,
    request: requestFromSnapshot(record.request),
    addedStreams: addedStreamsFrom(runs),
    runs,
    activeJob: activeJob === null ? null : { ...activeJob, checkedByAll },
    staleFindings: store.staleFindingsCount(record.id),
    gates: gatesForScan(store, runManager, record, {
      files,
      runs: rawRuns,
    }),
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

export const filterApiFiles = (
  rows: readonly HistoryFileRow[],
  f: Pick<FilesQuery, "verdict" | "directory">,
): readonly HistoryFileRow[] =>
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
    record?.request?.judge === "jev" &&
    record.request.detectors.includes(historicJevFingerprint())
      ? historicJevFingerprint()
      : undefined;
  return applyJudgmentOverlay(
    store.consolidatedFindings(scanId),
    files,
    store.judgments(scanId),
    judgeFp,
  );
};

/** HistoryStore returns pages but has no repo-substring/count query; the
 * list adapter fills that part of the C10 contract. */
export const uiReadStoreFrom = (store: HistoryStore): UiReadStore => ({
  listScans: (query) => listApiScans(store, query),
  getScan: (scanId) => store.getScan(scanId),
  consolidatedFindings: (scanId) => consolidatedJudgedFindings(store, scanId),
  consolidatedFiles: (scanId) => store.consolidatedFiles(scanId),
  scanCounts: (scanId) => {
    const files = store.consolidatedFiles(scanId);
    return countsFromRows(
      consolidatedJudgedFindings(store, scanId, files),
      files,
    );
  },
  scanCard: (record) => {
    // One consolidated-files load feeds judged findings, counts and
    // coverage together — the list path must not re-read rows per scan.
    const files = store.consolidatedFiles(record.id);
    return {
      counts: countsFromRows(
        consolidatedJudgedFindings(store, record.id, files),
        files,
      ),
      coverage: coverageForRecord(record, files),
    };
  },
  scanRuns: (scanId) => store.scanRuns(scanId),
  staleFindingsCount: (scanId) => store.staleFindingsCount(scanId),
  lockState: (scanId) => store.lockState(scanId),
  manifest: (scanId) => store.manifest(scanId),
  manifestEntry: (scanId, path) => store.manifestEntry(scanId, path),
});
