import type { DetectorId } from "../../domain/finding/finding-kind.js";
import type { FileVerdict } from "../../domain/verdict/verdict.js";
import { fuseFindings } from "../fusion-mask/fusion.service.js";
import { buildPiRunData, callDurationFor } from "../pi/scan-pi-report.js";
import { type CacheStore, createNullCacheStore } from "../ports/cache.port.js";
import type { Detector } from "../ports/detector.port.js";
import { createStopController, statusOf } from "../scan-control/scan-stop-controller.js";
import type { DispatchScope } from "../scan-dispatch/scan-dispatch.js";
import { runTwoPhaseGroups } from "../scan-dispatch/scan-two-phase.js";
import { streamLimit } from "../scan-group/scan-pipeline.js";
import { readEntries, withPiSkip } from "../scan-group/scan-read.js";
import { createProgressTracker } from "../scan-progress/scan-progress.js";
import {
  buildVerdicts,
  skippedFileCount,
  sumCoverage,
  sumUsage,
} from "../scan-result/scan-aggregation.js";
import type {
  DedupeGroup,
  GroupScan,
  ScanConfig,
  ScanDeps,
  ScanOutcome,
  SemMap,
} from "../scan-result/scan-types.js";
import { compareStrings } from "../shared/compare.js";
import { elapsedMs, monotonicNow } from "../shared/scan-clock.js";
import { createSemaphore } from "../shared/semaphore.js";
import { createStateCell, type StateCell } from "../shared/state-cell.js";

/** Run orchestrator (spec scan-orchestration): discovery → decode/hash →
 * sha256 dedupe → bounded-concurrent fan-out across streams → cache →
 * fusion → verdicts/coverage/usage. No I/O of its own — every port is
 * injected; phases live in scan-pipeline and scan-two-phase. */

export type {
  FileDiagnostic,
  GroupCompleted,
  PiCoverageCounts,
  PiCoverageSummary,
  PiReportData,
  ScanConcurrency,
  ScanConfig,
  ScanDeadline,
  ScanDeps,
  ScanOutcome,
  ScanPhase,
  ScanProgress,
  ScanResume,
  ScanStatus,
  ScanTimings,
  ScanUsage,
  StreamCoverage,
} from "../scan-result/scan-types.js";

const resolveEnabled = (
  streams: readonly DetectorId[],
  detectors: readonly Detector[],
): readonly Detector[] => {
  const byId = new Map(detectors.map((d) => [d.id, d]));
  return streams.flatMap((id): Detector[] => {
    const detector = byId.get(id);
    if (detector === undefined) {
      throw new Error(`stream "${id}" enabled but no detector provided in deps`);
    }
    return [detector];
  });
};

const buildSemaphores = (enabled: readonly Detector[], config: ScanConfig): SemMap =>
  new Map(enabled.map((d) => [d.id, createSemaphore(streamLimit(config.concurrency, d))]));

/** Cache-store resolution lives inside runScan: reveal or a disabled
 * cache MUST structurally yield the null store — the composer cannot
 * wire plaintext into the cache incorrectly (security contract, spec D6). */
const resolveCacheStore = (config: ScanConfig, deps: ScanDeps): CacheStore =>
  config.reveal || !config.cacheEnabled ? createNullCacheStore() : deps.cache;

/** Per-run scope: dispatch scope plus the run start time — assembled
 * once in openRun, consumed by the phase bodies. */
interface RunScope extends DispatchScope {
  readonly started: number;
  readonly startedMonotonic: number;
}

/** The sink guard: a throwing on* callback aborts in-flight detectors
 * via sinkCtl and is rethrown after the dispatch settles. */
const sinkGuard =
  (sinkCtl: AbortController, sinkFailure: StateCell<unknown>) =>
  <T>(callback: (() => T) | undefined): T | undefined => {
    if (sinkCtl.signal.aborted || callback === undefined) {
      return undefined;
    }
    try {
      return callback();
    } catch (error) {
      sinkFailure.set(error);
      sinkCtl.abort(error);
      throw error;
    }
  };

/** Duplicate stream ids collapse keeping first-seen order — "pi,pi" is one
 * call and one coverage tally, not two. */
const dedupedStreams = (config: ScanConfig): ScanConfig => ({
  ...config,
  streams: [...new Set(config.streams)],
});

interface RunScopeParts {
  readonly config: ScanConfig;
  readonly deps: ScanDeps;
  readonly enabled: readonly Detector[];
  readonly stop: ReturnType<typeof createStopController>;
  readonly sinkCtl: AbortController;
  readonly sinkFailure: StateCell<unknown>;
  readonly failCtl: AbortController;
  readonly failFast: StateCell<unknown>;
  readonly callSink: RunScope["callSink"];
}

const assembleRunScope = (parts: RunScopeParts): RunScope => {
  const { config, deps, enabled, stop, sinkCtl, sinkFailure, failCtl, failFast, callSink } = parts;
  return {
    config,
    deps,
    started: deps.now(),
    startedMonotonic: monotonicNow(deps),
    enabled,
    semaphores: buildSemaphores(enabled, config),
    stop,
    sinkCtl,
    sinkFailure,
    failCtl,
    failFast,
    hasFailed: () => failCtl.signal.aborted,
    hasSinkFailed: () => sinkCtl.signal.aborted,
    callSink,
    tracker: createProgressTracker(config.streams, (progress) =>
      callSink(() => deps.onProgress?.(progress)),
    ),
    runDeps: {
      ...deps,
      cache: resolveCacheStore(config, deps),
      signal: AbortSignal.any([stop.signal, sinkCtl.signal, failCtl.signal]),
    },
  };
};

const openRun = (config: ScanConfig, deps: ScanDeps): RunScope => {
  const deduped = dedupedStreams(config);
  const sinkCtl = new AbortController();
  const sinkFailure = createStateCell<unknown>(undefined);
  const callSink = sinkGuard(sinkCtl, sinkFailure);
  const failCtl = new AbortController();
  const failFast = createStateCell<unknown>(undefined);
  const stop = createStopController(deps);
  // Only stop.dispose() releases the armed deadline timer, and openRun runs
  // OUTSIDE runScan's try/finally: a later throw must dispose it here.
  try {
    const enabled = resolveEnabled(deduped.streams, deps.detectors);
    return assembleRunScope({
      config: deduped,
      deps,
      enabled,
      stop,
      sinkCtl,
      sinkFailure,
      failCtl,
      failFast,
      callSink,
    });
  } catch (error) {
    stop.dispose();
    throw error;
  }
};

interface ReadPhase {
  readonly groups: readonly DedupeGroup[];
  readonly skipped: readonly FileVerdict[];
}

const readPhaseHashesOf = (
  groups: readonly DedupeGroup[],
): readonly { readonly path: string; readonly sha256: string }[] =>
  groups.flatMap((group) =>
    group.skippedReason === undefined
      ? group.paths.map((path) => ({ path, sha256: group.canonical.sha256 }))
      : [],
  );

/** discover → read + the manifest/hash/read-verdict sink emissions. */
const discoverAndRead = async (scope: RunScope): Promise<ReadPhase> => {
  const { config, deps, runDeps, tracker, callSink } = scope;
  tracker.enter("discover");
  const entries = (await deps.discovery.list(config.targetDir))
    .slice()
    .sort((a, b) => compareStrings(a.path, b.path));
  callSink(() => deps.onDiscoveredEntries?.(entries));
  tracker.enter("read");
  const { groups, skipped } = await readEntries(entries, config, runDeps);
  const readPhaseHashes = readPhaseHashesOf(groups);
  callSink(() => deps.onReadPhaseHashes?.(readPhaseHashes));
  // Pure read-phase verdicts never become groups — emit them up front
  // so the history writer's files rows match ScanOutcome.files even
  // when a stop leaves every group undispatched. A run without Pi hands
  // them over without a Pi state, so a stream added later never
  // overwrites a stored one (spec dashboard-history-coverage).
  const readVerdicts = scope.enabled.some(({ id }) => id === "pi")
    ? withPiSkip(skipped, "file-excluded")
    : skipped;
  callSink(() => deps.onReadPhaseVerdicts?.(readVerdicts));
  const files = groups.reduce((sum, group) => sum + group.paths.length, 0) + skipped.length;
  const readErrors = skipped.filter(({ verdict }) => verdict === "error");
  tracker.begin({
    total: groups.length,
    readSkipped: skipped.length - readErrors.length,
    files,
    readErrors: readErrors.length,
  });
  return { groups, skipped: readVerdicts };
};

const assembleOutcome = (
  scans: readonly GroupScan[],
  skipped: readonly FileVerdict[],
  scope: RunScope,
): ScanOutcome => {
  scope.tracker.enter("fuse");
  const fused = fuseFindings(scans.flatMap((s) => s.findings));
  const { piData, readSkipped } = buildPiRunData({
    scans,
    skipped,
    enabled: scope.enabled,
    config: scope.config,
  });
  return {
    findings: fused,
    files: buildVerdicts(scans, readSkipped, fused),
    coverage: sumCoverage(scans, scope.config.streams, skipped),
    skippedFiles: skippedFileCount(scans, scope.config.streams, skipped),
    diagnostics: scans.flatMap((s) => s.diagnostics),
    usage: sumUsage(scans),
    ...piData,
    durationMs: scope.deps.now() - scope.started,
    status: statusOf(scope.stop.reason()),
    progress: scope.tracker.enter("done"),
    timings: {
      totalWallMs: elapsedMs(scope.startedMonotonic, monotonicNow(scope.deps)),
      piCallMs: callDurationFor(scans, "pi"),
    },
  };
};

export const runScan = async (config: ScanConfig, deps: ScanDeps): Promise<ScanOutcome> => {
  const scope = openRun(config, deps);
  // The deadline timer is armed at controller creation — every phase
  // below stays inside try/finally so a throwing port or callback can
  // never leak it.
  try {
    const { groups, skipped } = await discoverAndRead(scope);
    const scans = await runTwoPhaseGroups(groups, scope);
    return assembleOutcome(scans, skipped, scope);
  } finally {
    scope.stop.dispose();
  }
};
