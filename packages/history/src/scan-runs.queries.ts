// Read side of createScanRuns' api: run listing, resume-key lookup and
// the stored-result hydration resume feeds ScanDeps.resume.completed.
// Shares the ScanRunsCtx of scan-runs.impl.ts; the factory merges it
// with the write-side api.

import type { Finding, StoredDetectorResult } from "@codescan/core";
import { OSS_TOOLS, PATH_GROUP_KEY_PREFIX } from "@codescan/core";

import { findingFromRow } from "./history-finding-rows.js";
import { resumeKeyFromRow } from "./history-rows.js";
import { scanRunFromRow } from "./history-run-rows.js";
import type { ScanRunRecord } from "./history-store.js";
import type {
  RunFingerprint,
  StoredResultFingerprint,
} from "./history-store.js";
import type { ScanRunsCtx } from "./scan-runs.impl.js";

/** Resume keys of one stream, fenced by the scan's request/detector
 * fingerprints — a resumed run only claims keys its own config wrote. */
const fencedKeys = (
  ctx: ScanRunsCtx,
  scanId: string,
  streamKey: string,
  fp: RunFingerprint,
): readonly string[] =>
  ctx.stmts.keysForStream
    .all(
      scanId,
      fp.inputFp,
      streamKey,
      streamKey,
      streamKey,
      fp.detectorFp ?? null,
      fp.detectorFp ?? null,
    )
    .map(resumeKeyFromRow);

const completedKeys = (
  ctx: ScanRunsCtx,
  scanId: string,
  streamKey: string,
  fp: RunFingerprint,
): ReadonlySet<string> => new Set(fencedKeys(ctx, scanId, streamKey, fp));

/** Engine subset of an `oss:<tool+tool>` stream key; undefined for the
 * bare `oss` key (full coverage — claims every oss finding of the group)
 * and for non-oss keys. */
const OSS_KEY_PREFIX = "oss:";
const KNOWN_OSS_TOOLS = new Set<string>(OSS_TOOLS);

const ossToolsOf = (streamKey: string): readonly string[] | undefined =>
  streamKey.startsWith(OSS_KEY_PREFIX)
    ? streamKey.slice(OSS_KEY_PREFIX.length).split("+")
    : undefined;

/** Whether a group's stored finding belongs to this stream's stored
 * result. A subset includes a finding when at least one known engine in
 * its provenance belongs to the subset; known other-engine findings are
 * filtered, while missing or unknown provenance forces a miss below. */
const coversStream = (
  finding: Finding,
  streamKey: string,
  ossTools: readonly string[] | undefined,
): boolean => {
  if (streamKey === "oss" || streamKey.startsWith(OSS_KEY_PREFIX)) {
    if (!finding.detectors.includes("oss")) {
      return false;
    }
    if (ossTools === undefined) {
      return true;
    }
    const engines = finding.engines;
    return engines?.some((engine) => ossTools.includes(engine)) ?? false;
  }
  return finding.detectors.includes(streamKey);
};

const ambiguousResult = (
  ctx: ScanRunsCtx,
  scanId: string,
  key: string,
  streamKey: string,
  fp: StoredResultFingerprint,
): boolean =>
  ctx.stmts.ambiguousResultProvenance.get(
    scanId,
    fp.baseInputFp ?? fp.inputFp,
    streamKey,
    fp.inputFp,
    fp.detectorFp ?? null,
    fp.detectorFp ?? null,
    scanId,
    key,
  ) !== undefined;

const unattributedSubsetFinding = (
  findings: readonly Finding[],
  ossTools: readonly string[] | undefined,
): boolean =>
  ossTools !== undefined &&
  findings.some((finding) => {
    if (!finding.detectors.includes("oss")) {
      return false;
    }
    const engines = finding.engines;
    // A finding with missing, empty or unknown engine provenance might
    // belong to this subset. Do not turn that ambiguity into clean [].
    return (
      engines === undefined ||
      engines.length === 0 ||
      engines.some((engine) => !KNOWN_OSS_TOOLS.has(engine))
    );
  });

const storedResultForKey = (
  ctx: ScanRunsCtx,
  scanId: string,
  key: string,
  streamKey: string,
  ossTools: readonly string[] | undefined,
  fp: StoredResultFingerprint,
): StoredDetectorResult | undefined => {
  const groupPart = key.slice(0, key.length - streamKey.length - 1);
  if (
    groupPart.startsWith(PATH_GROUP_KEY_PREFIX) ||
    ambiguousResult(ctx, scanId, key, streamKey, fp)
  ) {
    return undefined;
  }
  const findings = ctx.stmts.findingsForGroupSha
    .all(scanId, groupPart)
    .map(findingFromRow);
  if (unattributedSubsetFinding(findings, ossTools)) {
    // The row cannot be assigned to this subset safely. Returning a
    // clean [] would convert missing provenance into proof of no finding.
    return undefined;
  }
  return storedResultFromFindings(streamKey, ossTools, findings);
};

const storedResultFromFindings = (
  streamKey: string,
  ossTools: readonly string[] | undefined,
  findings: readonly Finding[],
): StoredDetectorResult => {
  const piReviews =
    streamKey === "pi"
      ? findings.flatMap((finding) => finding.piReviews ?? [])
      : undefined;
  return {
    findings: findings.filter((finding) =>
      coversStream(finding, streamKey, ossTools),
    ),
    ...(piReviews === undefined ? {} : { piReviews }),
  };
};

const storedResults = (
  ctx: ScanRunsCtx,
  scanId: string,
  streamKey: string,
  fp: StoredResultFingerprint,
): ReadonlyMap<string, StoredDetectorResult> => {
  const keys = ctx.stmts.keysForStoredResults
    .all(
      scanId,
      fp.baseInputFp ?? fp.inputFp,
      fp.inputFp,
      streamKey,
      streamKey,
      streamKey,
      fp.detectorFp ?? null,
      fp.detectorFp ?? null,
    )
    .map(resumeKeyFromRow);
  const ossTools = ossToolsOf(streamKey);
  const results = new Map<string, StoredDetectorResult>();
  for (const key of keys) {
    const result = storedResultForKey(
      ctx,
      scanId,
      key,
      streamKey,
      ossTools,
      fp,
    );
    if (result !== undefined) {
      results.set(key, result);
    }
  }
  return results;
};

export const scanRunsQueryApi = (ctx: ScanRunsCtx) => ({
  scanRuns: (scanId: string): readonly ScanRunRecord[] =>
    ctx.stmts.runsOfScan.all(scanId).map(scanRunFromRow),
  completedKeysForStream: (
    scanId: string,
    streamKey: string,
    fp: RunFingerprint,
  ): ReadonlySet<string> => completedKeys(ctx, scanId, streamKey, fp),
  storedResultsForStream: (
    scanId: string,
    streamKey: string,
    fp: StoredResultFingerprint,
  ): ReadonlyMap<string, StoredDetectorResult> =>
    storedResults(ctx, scanId, streamKey, fp),
});
