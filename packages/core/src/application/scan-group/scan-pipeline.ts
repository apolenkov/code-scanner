import type { DetectorId } from "../../domain/finding/finding-kind.js";
import type { DetectorCall } from "../detector-outcome/detector-outcome.js";
import { scanWithCache } from "../detector-outcome/detector-outcome.js";
import type { Detector } from "../ports/detector.port.js";
import { isStreamAborted, isStreamSkipped } from "../scan-control/scan-stream-control.js";
import {
  groupNeedsContent,
  type GroupNeedsContentRequest,
  readFailureOutcome,
  resumedOutcome,
  streamResumed,
  streamSkipped,
} from "../scan-control/scan-stream-resume.js";
import type { DetectorOutcome, StreamOutcome } from "../scan-result/scan-aggregation.js";
import { collectGroupScan } from "../scan-result/scan-aggregation.js";
import type {
  DedupeGroup,
  GroupScan,
  ScanConfig,
  ScanDeps,
  SemMap,
} from "../scan-result/scan-types.js";
import type { Semaphore } from "../shared/semaphore.js";
import { rereadGroup } from "./reread-group.js";

/** Internal run phases (spec scan-orchestration). Pure functions over
 * injected ports; the only I/O here is port calls. */

export const streamLimit = (concurrency: ScanConfig["concurrency"], detector: Detector): number => {
  const configured = detector.concurrency;
  switch (detector.id) {
    case "agw":
      return configured ?? concurrency.agw;
    case "pi":
      return configured ?? concurrency.pi;
    case "oss":
      return configured ?? concurrency.oss;
    default:
      // Custom/config-declared stream without its own limit falls back
      // to the file-read budget — conservative, still bounded.
      return configured ?? concurrency.files;
  }
};

/** A skipped stream never takes a semaphore slot: without this check a
 * skipped stream would still queue behind in-flight calls and hold the
 * admission window open. */
const skippedOutcome = (call: DetectorCall): StreamOutcome | undefined =>
  isStreamSkipped(call.deps, call.detector.id)
    ? { detector: call.detector, outcome: undefined, status: "skipped", interrupted: true }
    : undefined;

/** A stop after the detector answered keeps what it found, but drops the
 * failure's diagnostics: the stream is skipped, not errored. */
export const abortedOutcome = (
  detector: Detector,
  outcome: DetectorOutcome,
  callDurationMs: number | undefined,
): StreamOutcome => {
  const kept: DetectorOutcome | undefined =
    outcome.findings.length === 0 && outcome.usage === undefined
      ? undefined
      : { ...outcome, status: "skipped", diagnostics: [] };
  return {
    detector,
    outcome: kept,
    status: "skipped",
    interrupted: true,
    ...(callDurationMs === undefined ? {} : { callDurationMs }),
  };
};

const scanInSemaphore = ({ call, sem, stopped }: ScanStreamRequest): Promise<StreamOutcome> =>
  sem.run(async (): Promise<StreamOutcome> => {
    const { detector, deps } = call;
    // Grace protects calls already running, not work waiting for a slot.
    if (stopped() || isStreamAborted(deps, detector.id)) {
      return { detector, outcome: undefined, status: "skipped", interrupted: true };
    }
    const outcome = await scanWithCache(call);
    const callDuration = outcome.callDurationMs;
    if (isStreamAborted(deps, detector.id) && outcome.status !== "checked") {
      return abortedOutcome(detector, outcome, callDuration);
    }
    return {
      detector,
      outcome,
      status: outcome.status,
      ...(callDuration === undefined ? {} : { callDurationMs: callDuration }),
    };
  });

interface ScanStreamRequest {
  readonly stopped: () => boolean;
  readonly call: DetectorCall;
  readonly sem: Semaphore;
  readonly piEligible: ReadonlySet<string>;
  readonly readFailure: string | undefined;
}

/** One stream on one group: skip → resume → re-read-failure gates, then
 * the semaphore-bound scan. Inside the semaphore, an already-aborted
 * signal counts skipped — the detector never ran, so resume must re-run
 * it (only `checked` keys are persisted), and a detector that would hang
 * waiting for a fresh abort event never starts. */
const scanStream = async (request: ScanStreamRequest): Promise<StreamOutcome> => {
  const { call, piEligible, readFailure } = request;
  const { detector, group, config, deps } = call;
  const skipped = skippedOutcome(call);
  if (skipped !== undefined) {
    return skipped;
  }
  if (streamSkipped(group, detector, piEligible)) {
    return { detector, outcome: undefined, status: "skipped" };
  }
  const resumed = resumedOutcome(streamResumed({ group, detector, config, deps }), detector, group);
  if (resumed !== undefined) {
    return resumed;
  }
  if (readFailure !== undefined) {
    return {
      detector,
      outcome: readFailureOutcome(readFailure),
      status: "error",
    };
  }
  return scanInSemaphore(request);
};

interface BoundStream {
  readonly detector: Detector;
  readonly sem: Semaphore;
}

const bindStreams = (detectors: readonly Detector[], semaphores: SemMap): readonly BoundStream[] =>
  detectors.map((detector) => {
    const sem = semaphores.get(detector.id);
    if (sem === undefined) {
      throw new Error(`no semaphore for ${detector.id}`);
    }
    return { detector, sem };
  });

interface ReadForGroupRequest extends GroupNeedsContentRequest {
  readonly filesSem: Semaphore;
}

const readForGroup = (request: ReadForGroupRequest): ReturnType<typeof rereadGroup> =>
  groupNeedsContent({
    group: request.group,
    detectors: request.detectors,
    piEligible: request.piEligible,
    config: request.config,
    deps: request.deps,
    prescanned: request.prescanned,
  })
    ? rereadGroup({
        group: request.group,
        config: request.config,
        deps: request.deps,
        filesSem: request.filesSem,
      })
    : Promise.resolve({ item: undefined, failure: undefined });

export interface ScanGroupRequest {
  readonly stopped: () => boolean;
  readonly group: DedupeGroup;
  readonly detectors: readonly Detector[];
  readonly semaphores: SemMap;
  readonly filesSem: Semaphore;
  readonly piEligible: ReadonlySet<string>;
  readonly config: ScanConfig;
  readonly deps: ScanDeps;
  readonly prescanned?: ReadonlyMap<DetectorId, StreamOutcome> | undefined;
}

/** Phase B: run one dedupe group across all enabled streams. A content
 * group with at least one runnable stream is re-read first — every
 * stream of the group shares those bytes; skipped/resumed streams do
 * not need them and an all-resumed group costs no second read.
 * `prescanned` carries
 * stream outcomes already produced for this group by a shared batch
 * (packing of small files) — those streams are neither re-read nor
 * re-scanned. */
export const scanGroup = async (request: ScanGroupRequest): Promise<GroupScan> => {
  const { group, detectors, semaphores, filesSem, piEligible, config, deps, prescanned } = request;
  const streams = bindStreams(detectors, semaphores);
  const { item, failure } = await readForGroup({
    group,
    detectors,
    filesSem,
    piEligible,
    config,
    deps,
    prescanned,
  });
  const shared = { group, config, deps, item };
  const outcomes = await Promise.all(
    streams.map(({ detector, sem }) => {
      const pre = prescanned?.get(detector.id);
      return pre === undefined
        ? scanStream({
            stopped: request.stopped,
            call: { ...shared, detector },
            sem,
            piEligible,
            readFailure: failure,
          })
        : Promise.resolve(pre);
    }),
  );
  return collectGroupScan(group, outcomes);
};
