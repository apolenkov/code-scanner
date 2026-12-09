import type { FileItem } from "../domain/file-item.js";
import type { DetectorId } from "../domain/finding-kind.js";
import type { Detector } from "./detector.port.js";
import type { DetectorCall } from "./detector-outcome.js";
import { scanWithCache } from "./detector-outcome.js";
import { GENERIC_ERROR_CODE, safeCode } from "./safe-diagnostic-codes.js";
import type { DetectorOutcome, StreamOutcome } from "./scan-aggregation.js";
import { collectGroupScan } from "./scan-aggregation.js";
import { isStreamAborted, isStreamSkipped } from "./scan-stream-control.js";
import {
  groupNeedsContent,
  readFailureOutcome,
  resumedOutcome,
  streamResumed,
  streamSkipped,
} from "./scan-stream-resume.js";
import type {
  DedupeGroup,
  GroupScan,
  ScanConfig,
  ScanDeps,
  SemMap,
} from "./scan-types.js";
import type { Semaphore } from "./semaphore.js";

/** Internal run phases (spec scan-orchestration). Pure functions over
 * injected ports; the only I/O here is port calls. */

export const streamLimit = (
  concurrency: ScanConfig["concurrency"],
  detector: Detector,
): number => {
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

const signalAborted = (signal: AbortSignal | undefined): boolean =>
  signal?.aborted === true;

/** A skipped stream never takes a semaphore slot: without this check a
 * skipped stream would still queue behind in-flight calls and hold the
 * admission window open. */
const skippedOutcome = (call: DetectorCall): StreamOutcome | undefined =>
  isStreamSkipped(call.deps, call.detector.id)
    ? { detector: call.detector, outcome: undefined, status: "skipped" }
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
    ...(callDurationMs === undefined ? {} : { callDurationMs }),
  };
};

const FILE_CHANGED = "file-changed";

const scanInSemaphore = (
  call: DetectorCall,
  sem: Semaphore,
): Promise<StreamOutcome> =>
  sem.run(async (): Promise<StreamOutcome> => {
    const { detector, deps } = call;
    if (isStreamAborted(deps, detector.id)) {
      return { detector, outcome: undefined, status: "skipped" };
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

/** One stream on one group: skip → resume → re-read-failure gates, then
 * the semaphore-bound scan. Inside the semaphore, an already-aborted
 * signal counts skipped — the detector never ran, so resume must re-run
 * it (only `checked` keys are persisted), and a detector that would hang
 * waiting for a fresh abort event never starts. */
const scanStream = async (
  call: DetectorCall,
  sem: Semaphore,
  piEligible: ReadonlySet<string>,
  readFailure: string | undefined,
): Promise<StreamOutcome> => {
  const { detector, group, config, deps } = call;
  const skipped = skippedOutcome(call);
  if (skipped !== undefined) {
    return skipped;
  }
  if (streamSkipped(group, detector, piEligible)) {
    return { detector, outcome: undefined, status: "skipped" };
  }
  const resumed = resumedOutcome(
    streamResumed(group, detector, config, deps),
    detector,
    group,
  );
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
  return scanInSemaphore(call, sem);
};

/** Re-read every path in the group through the shared files semaphore.
 * Only the canonical text is retained; any drift in any duplicate
 * path fails the whole group before its bytes reach a detector. */
type MemberRead =
  | { readonly status: "aborted" }
  | { readonly status: "failure"; readonly code: string }
  | { readonly status: "read"; readonly item: FileItem };

const rereadMember = async (
  member: DedupeGroup["members"][number],
  group: DedupeGroup,
  config: ScanConfig,
  deps: ScanDeps,
  filesSem: Semaphore,
): Promise<MemberRead> => {
  if (signalAborted(deps.signal)) {
    return { status: "aborted" };
  }
  const reread = await filesSem.run(() =>
    deps.fileSource.read(member, {
      maxFileBytes: config.maxFileBytes,
      rootDir: config.targetDir,
    }),
  );
  if (signalAborted(deps.signal)) {
    return { status: "aborted" };
  }
  if (!reread.ok) {
    return {
      status: "failure",
      code:
        "error" in reread
          ? safeCode(reread.error.code, GENERIC_ERROR_CODE)
          : FILE_CHANGED,
    };
  }
  if (
    reread.item.sha256 !== member.sha256 ||
    reread.item.sha256 !== group.canonical.sha256
  ) {
    return { status: "failure", code: FILE_CHANGED };
  }
  return { status: "read", item: reread.item };
};

export const rereadGroup = async (
  group: DedupeGroup,
  config: ScanConfig,
  deps: ScanDeps,
  filesSem: Semaphore,
): Promise<{ item: FileItem | undefined; failure: string | undefined }> => {
  let canonicalItem: FileItem | undefined;
  for (const member of group.members) {
    const result = await rereadMember(member, group, config, deps, filesSem);
    if (result.status === "aborted") {
      return { item: undefined, failure: undefined };
    }
    if (result.status === "failure") {
      return { item: undefined, failure: result.code };
    }
    if (member.path === group.canonical.path) {
      canonicalItem = result.item;
    }
  }
  return canonicalItem === undefined
    ? { item: undefined, failure: FILE_CHANGED }
    : { item: canonicalItem, failure: undefined };
};

interface BoundStream {
  readonly detector: Detector;
  readonly sem: Semaphore;
}

const bindStreams = (
  detectors: readonly Detector[],
  semaphores: SemMap,
): readonly BoundStream[] =>
  detectors.map((detector) => {
    const sem = semaphores.get(detector.id);
    if (sem === undefined) {
      throw new Error(`no semaphore for ${detector.id}`);
    }
    return { detector, sem };
  });

const readForGroup = (
  group: DedupeGroup,
  detectors: readonly Detector[],
  filesSem: Semaphore,
  piEligible: ReadonlySet<string>,
  config: ScanConfig,
  deps: ScanDeps,
  prescanned: ReadonlyMap<DetectorId, StreamOutcome> | undefined,
): ReturnType<typeof rereadGroup> =>
  groupNeedsContent(group, detectors, piEligible, config, deps, prescanned)
    ? rereadGroup(group, config, deps, filesSem)
    : Promise.resolve({ item: undefined, failure: undefined });

/** Phase B: run one dedupe group across all enabled streams. A content
 * group with at least one runnable stream is re-read first — every
 * stream of the group shares those bytes; skipped/resumed streams do
 * not need them and an all-resumed group costs no second read.
 * `prescanned` carries
 * stream outcomes already produced for this group by a shared batch
 * (packing of small files) — those streams are neither re-read nor
 * re-scanned. */
export const scanGroup = async (
  group: DedupeGroup,
  detectors: readonly Detector[],
  semaphores: SemMap,
  filesSem: Semaphore,
  piEligible: ReadonlySet<string>,
  config: ScanConfig,
  deps: ScanDeps,
  prescanned?: ReadonlyMap<DetectorId, StreamOutcome>,
): Promise<GroupScan> => {
  const streams = bindStreams(detectors, semaphores);
  const { item, failure } = await readForGroup(
    group,
    detectors,
    filesSem,
    piEligible,
    config,
    deps,
    prescanned,
  );
  const shared = { group, config, deps, item };
  const outcomes = await Promise.all(
    streams.map(
      ({ detector, sem }) =>
        prescanned?.get(detector.id) ??
        scanStream({ ...shared, detector }, sem, piEligible, failure),
    ),
  );
  return collectGroupScan(group, outcomes);
};
