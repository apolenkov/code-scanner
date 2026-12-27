// Verdict/coverage/usage aggregation (spec scan-orchestration phase C).
// Split from scan-pipeline.ts to keep each module under the max-lines
// budget; pure functions over GroupScan data. The phase-B fold
// (per-stream outcomes → GroupScan) lives in group-scan.ts and is
// re-exported here so existing import sites keep working.

import type { Finding, PiReviewProvenance } from "../../domain/finding/finding.js";
import type { DetectorId } from "../../domain/finding/finding-kind.js";
import type { SkipReason } from "../../domain/verdict/file-item.js";
import type { FileVerdict } from "../../domain/verdict/verdict.js";
import { reportedStatus, streamStatusOf } from "../pi/reported-status.js";
import { compareStrings } from "../shared/compare.js";
import type {
  GroupScan,
  PiCoverageCounts,
  PiCoverageSummary,
  PiReportData,
  ScanConfig,
  ScanOutcome,
  StreamCoverage,
  StreamStatus,
} from "./scan-types.js";

export type { DetectorOutcome, StreamOutcome } from "./group-scan.js";
export { collectGroupScan } from "./group-scan.js";

// Map EVERY group path to its canonical — never trust finding.paths[0]:
// mergeCluster re-sorts paths and the canonical is the UTF-16 code-unit-minimum
// path of the dedupe group, so the two agree by construction — but a
// paths[0]-keyed lookup historically dropped the finding when orders
// diverged (file reported clean).
const canonicalByPathOf = (scans: readonly GroupScan[]): ReadonlyMap<string, string> =>
  new Map(
    scans.flatMap((scan) =>
      scan.group.paths.map((path) => [path, scan.group.canonical.path] as const),
    ),
  );

const idsByCanonicalOf = (
  fused: readonly Finding[],
  canonicalByPath: ReadonlyMap<string, string>,
): ReadonlyMap<string, readonly string[]> => {
  const pairs = fused.flatMap((finding) => {
    const canonical = finding.paths
      .map((path) => canonicalByPath.get(path))
      .find((c) => c !== undefined);
    return canonical === undefined ? [] : [[canonical, finding.id] as const];
  });
  return new Map(
    [...Map.groupBy(pairs, ([canonical]) => canonical)].map(([canonical, list]) => [
      canonical,
      list.map(([, id]) => id),
    ]),
  );
};

// Per-path Pi state rides every verdict variant — the file-level
// verdict never hides why Pi did or did not run.
const piStateOf = (scan: GroupScan) => ({
  ...(scan.piStatus === undefined ? {} : { piStatus: scan.piStatus }),
  ...(scan.piReason === undefined ? {} : { piReason: scan.piReason }),
  ...(scan.piSelectionReason === undefined ? {} : { piSelectionReason: scan.piSelectionReason }),
});

// The skip reason a non-errored, non-flagged group reports. A
// pseudo-group keeps its read-phase reason (oversized/binary file that
// even repo-side detectors cleared). A stream that skipped the group
// (detector limit, pi cap, abort gate) never checked the file —
// "clean" would lie about coverage (spec finding-model: file verdict).
// The two-phase pipeline keeps the same states on piStatus instead of
// the per-stream ledger. `not-selected` is not a technical skip.
const skipReasonOf = (scan: GroupScan): SkipReason | undefined => {
  if (scan.group.skippedReason !== undefined) {
    return scan.group.skippedReason;
  }
  const unchecked =
    [...scan.perStream.values()].includes("skipped") ||
    (scan.piStatus !== undefined &&
      scan.piStatus !== "checked" &&
      scan.piStatus !== "not-selected");
  if (!unchecked) {
    return undefined;
  }
  return "detector-skip";
};

const pathVerdict = (
  scan: GroupScan,
  path: string,
  idsByCanonical: ReadonlyMap<string, readonly string[]>,
): FileVerdict => {
  const findingIds = [...(idsByCanonical.get(scan.group.canonical.path) ?? [])];
  const piState = piStateOf(scan);
  if (scan.errorCode !== undefined) {
    return {
      path,
      verdict: "error",
      code: scan.errorCode,
      findingIds,
      ...piState,
    };
  }
  if (findingIds.length > 0) {
    return { path, verdict: "flagged", findingIds, ...piState };
  }
  const reason = skipReasonOf(scan);
  if (reason !== undefined) {
    return { path, verdict: "skipped", reason, findingIds, ...piState };
  }
  return { path, verdict: "clean", findingIds, ...piState };
};

/** Phase C: verdicts for groups and skipped + coverage + determinism. */
export const buildVerdicts = (
  scans: readonly GroupScan[],
  skipped: readonly FileVerdict[],
  fused: readonly Finding[],
): readonly FileVerdict[] => {
  const canonicalByPath = canonicalByPathOf(scans);
  const idsByCanonical = idsByCanonicalOf(fused, canonicalByPath);
  const groupVerdicts = scans.flatMap((scan) =>
    scan.group.paths.map((path) => pathVerdict(scan, path, idsByCanonical)),
  );
  return [...groupVerdicts, ...skipped].sort((a, b) => compareStrings(a.path, b.path));
};

interface CoverageDelta {
  readonly id: DetectorId;
  readonly status: StreamStatus;
  readonly files: number;
}

const zeroCoverage = (): StreamCoverage => ({
  checked: 0,
  skipped: 0,
  errors: 0,
});

const addDelta = (counter: StreamCoverage, delta: CoverageDelta): StreamCoverage => {
  if (delta.status === "checked") return { ...counter, checked: counter.checked + delta.files };
  if (delta.status === "error") return { ...counter, errors: counter.errors + delta.files };
  return { ...counter, skipped: counter.skipped + delta.files };
};

const scanDeltas = (
  scans: readonly GroupScan[],
  streams: readonly DetectorId[],
): readonly CoverageDelta[] =>
  scans.flatMap((scan) =>
    streams.flatMap((id): readonly CoverageDelta[] => {
      const status = streamStatusOf(scan, id);
      if (status === undefined) return [];
      // Coverage counts files (StreamCoverage), not dedupe groups —
      // one group stands for every path sharing its content.
      return [
        {
          id,
          status: reportedStatus(scan.group, status),
          files: scan.group.paths.length,
        },
      ];
    }),
  );

/** Count a skipped group once per path, even when another stream flags it. */
export const skippedFileCount = (
  scans: readonly GroupScan[],
  streams: readonly DetectorId[],
  preDetection: readonly FileVerdict[],
): number =>
  scans.reduce(
    (count, scan) => {
      const missed = streams.some((id) => {
        const status = streamStatusOf(scan, id);
        return status !== undefined && reportedStatus(scan.group, status) === "skipped";
      });
      return count + (missed ? scan.group.paths.length : 0);
    },
    preDetection.filter((file) => file.verdict === "skipped").length,
  );

export const sumCoverage = (
  scans: readonly GroupScan[],
  streams: readonly DetectorId[],
  preDetection: readonly FileVerdict[],
): Record<DetectorId, StreamCoverage> => {
  // Files cut before detection are skipped for every stream, except a read
  // failure: it is a check error, not a skip (spec finding-model).
  const preDetectionErrors = preDetection.filter((file) => file.verdict === "error").length;
  const preDetectionSkipped = preDetection.length - preDetectionErrors;
  const preDetectionDeltas = streams.flatMap((id): readonly CoverageDelta[] => [
    { id, status: "error", files: preDetectionErrors },
    { id, status: "skipped", files: preDetectionSkipped },
  ]);
  const deltas = [...scanDeltas(scans, streams), ...preDetectionDeltas];
  const byStream = Map.groupBy(deltas, (delta) => delta.id);
  const counters = streams.map((id): readonly [DetectorId, StreamCoverage] => [
    id,
    (byStream.get(id) ?? []).reduce(addDelta, zeroCoverage()),
  ]);
  return Object.fromEntries(counters) as Record<DetectorId, StreamCoverage>;
};

/** Only the `pi` stream's reported usage feeds the summary — other
 * streams' tokens are theirs to report on their own channel. */
export const sumUsage = (scans: readonly GroupScan[]): ScanOutcome["usage"] => ({
  piTokens: scans.reduce(
    (acc, s) => {
      const pi = s.usageByDetector.get("pi");
      return {
        input: acc.input + (pi?.input ?? 0),
        output: acc.output + (pi?.output ?? 0),
      };
    },
    { input: 0, output: 0 },
  ),
  piCalls: scans.filter((s) => s.piCalled).length,
  piAttempts: scans.reduce((sum, s) => sum + (s.usageByDetector.get("pi")?.attempts ?? 0), 0),
});

const pathCount = (scan: GroupScan): number => scan.group.paths.length;

const countPaths = (scans: readonly GroupScan[], predicate: (scan: GroupScan) => boolean): number =>
  scans.filter(predicate).reduce((sum, scan) => sum + pathCount(scan), 0);

const piCoverageOf = (scans: readonly GroupScan[], config: ScanConfig): PiCoverageSummary => {
  const piEnabled = config.streams.includes("pi");
  // Pseudo-groups carry a Pi state (technical-skip/file-excluded) but sit
  // outside the selection domain: eligible = selected + notSelected and
  // selected = checked + errors + technicalSkipped hold over eligible
  // content groups only (spec scan-orchestration-pi: pi coverage).
  // `notSelected` counts paths with the stored state `not-selected`; this
  // build never produces it.
  const eligible = (predicate: (scan: GroupScan) => boolean): number =>
    countPaths(scans, (scan) => scan.group.skippedReason === undefined && predicate(scan));
  const counts: PiCoverageCounts = {
    eligible: piEnabled ? eligible(() => true) : 0,
    selected: eligible((scan) => scan.piSelectionReason !== undefined),
    checked: eligible((scan) => scan.piStatus === "checked"),
    notSelected: eligible((scan) => scan.piStatus === "not-selected"),
    errors: eligible((scan) => scan.piStatus === "error"),
    technicalSkipped: eligible((scan) => scan.piStatus === "technical-skip"),
    calls: scans.filter((scan) => scan.piCalled).length,
  };
  return { mode: "full", ...counts };
};

export interface PiReportDataInput {
  readonly scans: readonly GroupScan[];
  readonly excludedPaths: number;
  readonly config: ScanConfig;
  readonly provenance: PiReviewProvenance | null;
}

export const buildPiReportData = (input: PiReportDataInput): PiReportData => ({
  piCoverage: piCoverageOf(input.scans, input.config),
  piProvenance: input.provenance,
});
