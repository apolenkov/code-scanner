// Phase B fold: per-stream outcomes → one GroupScan (spec
// scan-orchestration). Split from scan-aggregation.ts so each module
// stays under the max-lines budget; pure functions over detector output.

import type { Finding, PiFindingReview, PiReviewProvenance } from "../../domain/finding/finding.js";
import type { DetectorId } from "../../domain/finding/finding-kind.js";
import type { Detector, ScanDiagnostic, TokenUsage } from "../ports/detector.port.js";
import type { DedupeGroup, GroupScan, StreamStatus } from "./scan-types.js";

/** A stream's normalized per-group result — findings already masked and
 * re-attributed by the pipeline (spec finding-model). */
export interface DetectorOutcome {
  readonly findings: readonly Finding[];
  readonly diagnostics: readonly ScanDiagnostic[];
  readonly usage: TokenUsage | undefined;
  readonly called: boolean;
  readonly status: StreamStatus;
  /** Absent for cache/resume hits and streams that never called scan(). */
  readonly callDurationMs?: number;
  readonly piReviews?: readonly PiFindingReview[];
  readonly piReviewProvenance?: PiReviewProvenance;
}

/** One stream's per-group result — checked/error carry the outcome. */
export interface StreamOutcome {
  readonly detector: Detector;
  readonly outcome: DetectorOutcome | undefined;
  readonly status: StreamStatus;
  /** This skip was caused by a run stop or stream abort. */
  readonly interrupted?: true;
  /** Retained when stop handling suppresses an unfinished error outcome. */
  readonly callDurationMs?: number;
}

/** Per-detector token usage — keyed so that only the `pi` stream's spend
 * can feed ScanOutcome.usage; other streams' usage never contaminates
 * Pi totals. */
const addUsage = (acc: TokenUsage, usage: TokenUsage): TokenUsage => ({
  input: acc.input + usage.input,
  output: acc.output + usage.output,
  attempts: (acc.attempts ?? 0) + (usage.attempts ?? 1),
});

const usageByDetectorOf = (
  outcomes: readonly StreamOutcome[],
): ReadonlyMap<DetectorId, TokenUsage> => {
  const entries = outcomes.flatMap((outcome) => {
    const usage = outcome.outcome?.usage;
    return usage === undefined ? [] : [[outcome.detector.id, usage] as const];
  });
  return new Map(
    [...Map.groupBy(entries, ([id]) => id)].map(([id, list]) => [
      id,
      list.map(([, usage]) => usage).reduce(addUsage, { input: 0, output: 0, attempts: 0 }),
    ]),
  );
};

const detectorCallMsOf = (
  outcomes: readonly StreamOutcome[],
): ReadonlyMap<DetectorId, number> | undefined => {
  const entries = outcomes.flatMap((outcome) =>
    outcome.callDurationMs === undefined
      ? []
      : [[outcome.detector.id, outcome.callDurationMs] as const],
  );
  if (entries.length === 0) return undefined;
  return new Map(
    [...Map.groupBy(entries, ([id]) => id)].map(([id, list]) => [
      id,
      list.reduce((sum, [, ms]) => sum + ms, 0),
    ]),
  );
};

const interruptedStreams = (outcomes: readonly StreamOutcome[]) => {
  const ids = outcomes
    .filter((outcome) => outcome.interrupted === true)
    .map((outcome) => outcome.detector.id);
  return ids.length === 0 ? {} : { interruptedStreams: ids };
};

/** Phase B fold: per-stream outcomes → one GroupScan (findings union,
 * first error code, diagnostics re-pathed to the canonical file, token
 * usage per detector — tokens burned on error paths count too). */
export const collectGroupScan = (
  group: DedupeGroup,
  outcomes: readonly StreamOutcome[],
): GroupScan => {
  const piOutcome = outcomes.find((o) => o.detector.id === "pi")?.outcome;
  const detectorCallMs = detectorCallMsOf(outcomes);
  return {
    group,
    findings: outcomes.flatMap((o) => o.outcome?.findings ?? []),
    errorCode: outcomes.find((o) => o.status === "error")?.outcome?.diagnostics[0]?.code,
    diagnostics: outcomes.flatMap((o) =>
      (o.outcome?.diagnostics ?? []).map((diag) => ({
        ...diag,
        path: group.canonical.path,
        detector: o.detector.id,
      })),
    ),
    usageByDetector: usageByDetectorOf(outcomes),
    ...(detectorCallMs === undefined ? {} : { detectorCallMs }),
    piCalled: outcomes.some((o) => o.detector.id === "pi" && o.outcome?.called === true),
    ...(piOutcome?.piReviews === undefined ? {} : { piReviews: piOutcome.piReviews }),
    ...(piOutcome?.piReviewProvenance === undefined
      ? {}
      : { piReviewProvenance: piOutcome.piReviewProvenance }),
    perStream: new Map(outcomes.map((o) => [o.detector.id, o.status] as const)),
    ...interruptedStreams(outcomes),
  };
};
