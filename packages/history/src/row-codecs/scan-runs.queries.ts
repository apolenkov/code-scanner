// Read side of createScanRuns' api: run listing, resume-key lookup and
// the stored-result hydration resume feeds ScanDeps.resume.completed.
// Shares the ScanRunsCtx of scan-runs.impl.ts; the factory merges it
// with the write-side api.

import type { Finding, StoredDetectorResult } from "@codescan/core";
import { OSS_TOOLS, parseContentResumeKey } from "@codescan/core";

import { findingFromRow } from "../history-contract/history-finding-rows.js";
import { resumeKeyFromRow } from "../history-contract/history-rows.js";
import { scanRunFromRow } from "../history-contract/history-run-rows.js";
import type {
  HistoryStore,
  RunFingerprint,
  ScanRunRecord,
  StoredResultFingerprint,
} from "../history-contract/history-store.js";
import type { ScanRunsCtx } from "./scan-runs.impl.js";

interface StreamQuery {
  readonly scanId: string;
  readonly streamKey: string;
  readonly fp: RunFingerprint;
}

const streamKeyParams = (
  streamKey: string,
  detectorFp: string | undefined,
): readonly (string | null)[] => [
  streamKey,
  streamKey,
  streamKey,
  detectorFp ?? null,
  detectorFp ?? null,
];

/** Resume keys of one stream, fenced by the scan's request/detector
 * fingerprints — a resumed run only claims keys its own config wrote. */
const fencedKeys = (ctx: ScanRunsCtx, query: StreamQuery): readonly string[] =>
  ctx.stmts.keysForStream
    .all(query.scanId, query.fp.inputFp, ...streamKeyParams(query.streamKey, query.fp.detectorFp))
    .map(resumeKeyFromRow);

const completedKeys = (ctx: ScanRunsCtx, query: StreamQuery): ReadonlySet<string> =>
  new Set(fencedKeys(ctx, query));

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

interface AmbiguousResultInput {
  readonly scanId: string;
  readonly key: string;
  readonly streamKey: string;
  readonly fp: StoredResultFingerprint;
}

const ambiguousResult = (ctx: ScanRunsCtx, input: AmbiguousResultInput): boolean =>
  ctx.stmts.ambiguousResultProvenance.get(
    input.scanId,
    input.fp.baseInputFp ?? input.fp.inputFp,
    input.streamKey,
    input.fp.inputFp,
    input.fp.detectorFp ?? null,
    input.fp.detectorFp ?? null,
    input.scanId,
    input.key,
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

interface StoredResultKeyInput {
  readonly scanId: string;
  readonly key: string;
  readonly streamKey: string;
  readonly ossTools: readonly string[] | undefined;
  readonly fp: StoredResultFingerprint;
}

const storedResultForKey = (
  ctx: ScanRunsCtx,
  input: StoredResultKeyInput,
): StoredDetectorResult | undefined => {
  const parts = parseContentResumeKey(input.key);
  if (parts?.streamKey !== input.streamKey || ambiguousResult(ctx, input)) {
    return undefined;
  }
  const findings = ctx.stmts.findingsForGroupSha
    .all(input.scanId, parts.sha256)
    .map(findingFromRow);
  if (unattributedSubsetFinding(findings, input.ossTools)) {
    // The row cannot be assigned to this subset safely. Returning a
    // clean [] would convert missing provenance into proof of no finding.
    return undefined;
  }
  return storedResultFromFindings(input.streamKey, input.ossTools, findings);
};

const storedResultFromFindings = (
  streamKey: string,
  ossTools: readonly string[] | undefined,
  findings: readonly Finding[],
): StoredDetectorResult => {
  const piReviews =
    streamKey === "pi" ? findings.flatMap((finding) => finding.piReviews ?? []) : undefined;
  return {
    findings: findings.filter((finding) => coversStream(finding, streamKey, ossTools)),
    ...(piReviews === undefined ? {} : { piReviews }),
  };
};

const storedResults = (
  ctx: ScanRunsCtx,
  query: StreamQuery & { readonly fp: StoredResultFingerprint },
): ReadonlyMap<string, StoredDetectorResult> => {
  const keyRows = ctx.stmts.keysForStoredResults.all(
    query.scanId,
    query.fp.baseInputFp ?? query.fp.inputFp,
    query.fp.inputFp,
    ...streamKeyParams(query.streamKey, query.fp.detectorFp),
  );
  const ossTools = ossToolsOf(query.streamKey);
  const entries = keyRows.flatMap((row) => {
    const key = resumeKeyFromRow(row);
    const result = storedResultForKey(ctx, {
      scanId: query.scanId,
      key,
      streamKey: query.streamKey,
      ossTools,
      fp: query.fp,
    });
    return result === undefined ? [] : [[key, result] as const];
  });
  return new Map(entries);
};

export const scanRunsQueryApi = (
  ctx: ScanRunsCtx,
): Pick<HistoryStore, "scanRuns" | "completedKeysForStream" | "storedResultsForStream"> => ({
  scanRuns: (scanId: string): readonly ScanRunRecord[] =>
    ctx.stmts.runsOfScan.all(scanId).map(scanRunFromRow),
  completedKeysForStream: (
    scanId: string,
    streamKey: string,
    fp: RunFingerprint,
  ): ReadonlySet<string> => completedKeys(ctx, { scanId, streamKey, fp }),
  storedResultsForStream: (
    scanId: string,
    streamKey: string,
    fp: StoredResultFingerprint,
  ): ReadonlyMap<string, StoredDetectorResult> => storedResults(ctx, { scanId, streamKey, fp }),
});
