// Post-pass retry of errored streams (dashboard gate control). After the
// main pass, groups where a non-skipped stream ended `error` are re-run
// for that stream only, up to `maxAttempts` rounds with a `2s × attempt`
// pause between rounds. Skipped streams are never retried. Error outcomes
// are never cached, so every round really re-calls the detector.

import type { DetectorId } from "../domain/finding-kind.js";
import type { Detector } from "./detector.port.js";
import type { StopController } from "./scan-stop-controller.js";
import { isStreamSkipped } from "./scan-stream-control.js";
import type {
  DedupeGroup,
  GroupScan,
  ScanDeps,
  StreamRetryAttempt,
} from "./scan-types.js";

/** Pause between retry rounds: 2 s times the 1-based attempt number. */
const RETRY_PAUSE_MS = 2000;

const readMaxAttempts = (deps: ScanDeps): number => {
  const raw = deps.streamRetry?.maxAttempts;
  return typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? raw : 0;
};

const sleepMs = (
  deps: ScanDeps,
  ms: number,
  signal?: AbortSignal,
): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    const holder: { cancel: (() => void) | undefined } = {
      cancel: undefined,
    };
    const done = (): void => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = (): void => {
      holder.cancel?.();
      done();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    holder.cancel = deps.setTimer?.(done, ms);
    if (holder.cancel === undefined) done();
  });

/** Streams of one group still needing a retry round. */
const errorStreamsOf = (
  scan: GroupScan,
  enabled: ReadonlyMap<DetectorId, Detector>,
  deps: ScanDeps,
): readonly Detector[] => {
  const out: Detector[] = [];
  for (const [id, status] of scan.perStream) {
    if (status !== "error" || isStreamSkipped(deps, id)) continue;
    const detector = enabled.get(id);
    if (detector !== undefined) out.push(detector);
  }
  return out;
};

const pendingRetries = (
  groups: readonly DedupeGroup[],
  scans: readonly GroupScan[],
  enabled: ReadonlyMap<DetectorId, Detector>,
  deps: ScanDeps,
): ReadonlyMap<number, readonly Detector[]> => {
  const pending = new Map<number, readonly Detector[]>();
  for (const [index, scan] of scans.entries()) {
    if (groups[index] === undefined) continue;
    const detectors = errorStreamsOf(scan, enabled, deps);
    if (detectors.length > 0) pending.set(index, detectors);
  }
  return pending;
};

const notifyRound = (
  deps: ScanDeps,
  pending: ReadonlyMap<number, readonly Detector[]>,
  attempt: number,
  maxAttempts: number,
): void => {
  const seen = new Set<DetectorId>();
  for (const detectors of pending.values()) {
    for (const detector of detectors) {
      if (seen.has(detector.id)) continue;
      seen.add(detector.id);
      const note: StreamRetryAttempt = {
        stream: detector.id,
        attempt,
        maxAttempts,
      };
      deps.streamRetry?.onRetryAttempt?.(note);
    }
  }
};

const sumUsage = (
  left: GroupScan["usageByDetector"],
  right: GroupScan["usageByDetector"],
): GroupScan["usageByDetector"] => {
  const out = new Map(left);
  for (const [id, usage] of right) {
    const acc = out.get(id);
    out.set(id, {
      input: (acc?.input ?? 0) + usage.input,
      output: (acc?.output ?? 0) + usage.output,
      attempts: (acc?.attempts ?? 0) + (usage.attempts ?? 1),
    });
  }
  return out;
};

const sumDurations = (
  left: GroupScan["detectorCallMs"],
  right: GroupScan["detectorCallMs"],
): GroupScan["detectorCallMs"] => {
  if (left === undefined) return right;
  if (right === undefined) return left;
  const out = new Map(left);
  for (const [id, ms] of right) out.set(id, (out.get(id) ?? 0) + ms);
  return out;
};

/** First error code across the merged per-stream statuses. */
const mergedErrorCode = (
  perStream: ReadonlyMap<DetectorId, string>,
  diagnostics: GroupScan["diagnostics"],
): string | undefined =>
  diagnostics.find(
    (diagnostic) => perStream.get(diagnostic.detector) === "error",
  )?.code;

/** Findings of an earlier attempt stay unless the retry checked their
 * stream: a retry that fails or is stopped proves nothing about them. */
const mergedFindings = (
  base: GroupScan,
  retry: GroupScan,
  retried: ReadonlySet<DetectorId>,
): GroupScan["findings"] => {
  const fresh = new Set(retry.findings.map((finding) => finding.id));
  const kept = base.findings.filter((finding) => {
    const producer = finding.detectors[0];
    const superseded =
      producer !== undefined &&
      retried.has(producer) &&
      retry.perStream.get(producer) === "checked";
    return !superseded && !fresh.has(finding.id);
  });
  return [...kept, ...retry.findings];
};

/** Fold one retry outcome into the group's running result: retried
 * streams take the new status and diagnostics, every other stream keeps
 * its own. */
interface MergedEmissions {
  readonly findings: GroupScan["findings"];
  readonly diagnostics: GroupScan["diagnostics"];
  readonly perStream: GroupScan["perStream"];
  readonly errorCode: GroupScan["errorCode"];
}

const mergeEmissions = (
  base: GroupScan,
  retry: GroupScan,
  retried: ReadonlySet<DetectorId>,
): MergedEmissions => {
  const perStream = new Map([...base.perStream, ...retry.perStream]);
  const findings = mergedFindings(base, retry, retried);
  const diagnostics = [
    ...base.diagnostics.filter(
      (diagnostic) => !retried.has(diagnostic.detector),
    ),
    ...retry.diagnostics,
  ];
  return {
    findings,
    diagnostics,
    perStream,
    errorCode: mergedErrorCode(perStream, diagnostics),
  };
};

const mergeGroupScan = (
  base: GroupScan,
  retry: GroupScan,
  retried: ReadonlySet<DetectorId>,
): GroupScan => {
  const emissions = mergeEmissions(base, retry, retried);
  const durations = sumDurations(base.detectorCallMs, retry.detectorCallMs);
  const piReviews = retry.piReviews ?? base.piReviews;
  const piProvenance = retry.piReviewProvenance ?? base.piReviewProvenance;
  const piStatus = retry.piStatus ?? base.piStatus;
  const piReason = retry.piReason ?? base.piReason;
  const piSelection = retry.piSelectionReason ?? base.piSelectionReason;
  return {
    group: base.group,
    ...emissions,
    usageByDetector: sumUsage(base.usageByDetector, retry.usageByDetector),
    ...(durations === undefined ? {} : { detectorCallMs: durations }),
    piCalled: base.piCalled || retry.piCalled,
    ...(piReviews === undefined ? {} : { piReviews }),
    ...(piProvenance === undefined ? {} : { piReviewProvenance: piProvenance }),
    ...(piStatus === undefined ? {} : { piStatus }),
    ...(piReason === undefined ? {} : { piReason }),
    ...(piSelection === undefined ? {} : { piSelectionReason: piSelection }),
  };
};

/** The slice of dispatch state one retry round needs — structurally met
 * by DispatchScope, so no import of the dispatch module is required. */
interface RetryControl {
  readonly runDeps: ScanDeps;
  readonly stop: StopController;
  readonly hasFailed: () => boolean;
  readonly hasSinkFailed: () => boolean;
}

/** Group re-run without side effects plus the finished-group commit. */
export interface RetryRunner {
  readonly runGroup: (
    group: DedupeGroup,
    detectors: readonly Detector[],
  ) => Promise<GroupScan | undefined>;
  readonly finishGroup: (group: DedupeGroup, scan: GroupScan) => void;
}

const isHalted = (control: RetryControl): boolean =>
  control.runDeps.signal?.aborted === true ||
  control.hasFailed() ||
  control.hasSinkFailed() ||
  control.stop.check() !== undefined;

const runRound = async (
  groups: readonly DedupeGroup[],
  merged: GroupScan[],
  pending: ReadonlyMap<number, readonly Detector[]>,
  control: RetryControl,
  runner: RetryRunner,
): Promise<void> => {
  for (const [index, detectors] of pending) {
    if (isHalted(control)) return;
    const group = groups[index];
    if (group === undefined) continue;
    const partial = await runner.runGroup(group, detectors);
    if (partial === undefined) continue;
    const base = merged[index];
    if (base === undefined) continue;
    const retried = new Set(detectors.map((detector) => detector.id));
    merged[index] = mergeGroupScan(base, partial, retried);
    runner.finishGroup(group, merged[index]);
  }
};

/** Re-runs errored groups stream-by-stream until they check out or the
 * rounds run out. Returns the merged per-group results. */
export const retryErrorGroups = async (args: {
  readonly groups: readonly DedupeGroup[];
  readonly scans: readonly GroupScan[];
  readonly enabled: readonly Detector[];
  readonly control: RetryControl;
  readonly runner: RetryRunner;
}): Promise<GroupScan[]> => {
  const { groups, enabled, control, runner } = args;
  const maxAttempts = readMaxAttempts(control.runDeps);
  if (maxAttempts === 0) return [...args.scans];
  const byId = new Map(enabled.map((detector) => [detector.id, detector]));
  const merged = [...args.scans];
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const pending = pendingRetries(groups, merged, byId, control.runDeps);
    if (pending.size === 0) return merged;
    await sleepMs(
      control.runDeps,
      RETRY_PAUSE_MS * attempt,
      control.stop.signal,
    );
    if (isHalted(control)) return merged;
    notifyRound(control.runDeps, pending, attempt, maxAttempts);
    await runRound(groups, merged, pending, control, runner);
  }
  return merged;
};
