import type { DetectorId, OssTool } from "../domain/finding-kind.js";
import { OSS_TOOLS } from "../domain/finding-kind.js";
import { sha256Hex } from "../domain/sha256.js";
import { compareStrings } from "./compare.js";
import { reportedStatus } from "./reported-status.js";
import type {
  DedupeGroup,
  GroupScan,
  ScanPhase,
  ScanProgress,
  StreamCoverage,
  StreamStatus,
} from "./scan-types.js";

/** Progress accounting and stream-key helpers for runScan resume state. */

/** Canonical stream key inside a resume key / history stream row
 * (`<sha>|<streamKey>`, the StreamKey contract). A non-oss stream
 * keys by its detector id; the `oss` stream keys by its tool subset —
 * `oss:` + sorted unique tools joined `+`. The full set, explicit or
 * absent, collapses to bare `oss`: a historical `sha|oss` key always
 * meant full OSS coverage. `:` is a safe marker — custom detector ids
 * validate to `^[A-Za-z0-9_-]+$` and can never contain one. */
export const streamKeyOf = (
  stream: DetectorId,
  ossTools?: readonly OssTool[],
): string => {
  if (stream !== "oss") {
    return stream;
  }
  const tools = [...new Set(ossTools ?? OSS_TOOLS)].sort(compareStrings);
  const full =
    tools.length === OSS_TOOLS.length &&
    OSS_TOOLS.every((tool) => tools.includes(tool));
  return full ? "oss" : `oss:${tools.join("+")}`;
};

/** Resume-key scheme of a path-only pseudo-group — `path:` +
 * canonical path. History decodes it back to a by-path findings
 * lookup; the literal lives here so writer and reader agree. */
export const PATH_GROUP_KEY_PREFIX = "path:";

/** Resume key of one (group, stream) result. Content groups key by
 * sha256 — the same content under another path is the same work.
 * Path-only pseudo-groups have no hash and key by canonical path. The
 * stream key comes from {@link streamKeyOf} — bare detector id or
 * `oss[:<tools>]`. */
export const resumeKey = (
  group: DedupeGroup,
  streamKey: string,
  paths?: readonly string[],
): string => {
  if (group.skippedReason !== undefined) {
    return `${PATH_GROUP_KEY_PREFIX}${group.canonical.path}|${streamKey}`;
  }
  const pathWitness =
    paths === undefined ? "" : `paths:${pathSetFingerprint(paths)}|`;
  return `${group.canonical.sha256}|${pathWitness}${streamKey}`;
};

/** Stable witness for the exact group path set a path-dependent stream saw. */
export const pathSetFingerprint = (paths: readonly string[]): string =>
  sha256Hex(JSON.stringify([...paths].sort(compareStrings)));

export interface ResumeKeyParts {
  readonly sha256: string;
  readonly streamKey: string;
}

/** Decodes the content-key grammar shared by history reads and writes. */
export const parseContentResumeKey = (
  key: string,
): ResumeKeyParts | undefined => {
  const match = /^([0-9a-f]{64})\|(paths:[0-9a-f]{64}\|)?([^|]+)$/.exec(key);
  const sha256 = match?.[1];
  const streamKey = match?.[3];
  return sha256 === undefined || streamKey === undefined
    ? undefined
    : { sha256, streamKey };
};

export interface ProgressTracker {
  /** Enters a phase and emits the snapshot. */
  readonly enter: (phase: ScanPhase) => ScanProgress;
  /** Fixes the group total, books the read-phase skips and read errors
   * for every stream (as coverage does) and enters `scan`.
   * `files` is the file-unit denominator (sum of group paths +
   * read skips); absent on old callers — snapshots then omit it. */
  readonly begin: (
    total: number,
    readSkipped: number,
    files?: number,
    readErrors?: number,
  ) => ScanProgress;
  /** Records a completed group and emits the snapshot. Per-stream
   * counters advance by the group's path count — file units, as
   * coverage counts them. */
  readonly complete: (scan: GroupScan) => ScanProgress;
}

interface Counter {
  checked: number;
  skipped: number;
  errors: number;
}

const bump = (
  counter: Counter,
  status: "checked" | "skipped" | "error",
  files: number,
) => {
  if (status === "checked") {
    counter.checked += files;
  } else if (status === "error") {
    counter.errors += files;
  } else {
    counter.skipped += files;
  }
};

interface TrackerState {
  done: number;
  total: number;
  phase: ScanPhase;
  files?: number;
}

/** Snapshots are frozen copies: a consumer may keep any of them and
 * later completions must not reach back into it. */
const emitProgress = (
  counters: ReadonlyMap<DetectorId, Counter>,
  state: TrackerState,
  onProgress: ((progress: ScanProgress) => void) | undefined,
): ScanProgress => {
  const perStream = Object.fromEntries(
    [...counters].map(([id, c]) => [id, { ...c }]),
  ) as Record<DetectorId, StreamCoverage>;
  const snapshot: ScanProgress = Object.freeze({
    done: state.done,
    total: state.total,
    pending: state.total - state.done,
    perStream: Object.freeze(perStream),
    phase: state.phase,
    ...(state.files === undefined ? {} : { files: state.files }),
  });
  onProgress?.(snapshot);
  return snapshot;
};

const updateGroupStatus = (
  group: DedupeGroup,
  counter: Counter | undefined,
  statuses: Map<DetectorId, StreamStatus>,
  id: DetectorId,
  status: StreamStatus,
  files: number,
): void => {
  const previous = statuses.get(id);
  if (counter !== undefined && previous !== status) {
    if (previous !== undefined) {
      bump(counter, reportedStatus(group, previous), -files);
    }
    bump(counter, reportedStatus(group, status), files);
  }
  statuses.set(id, status);
};

/** A final Pi decision that needs no Pi call: a read-phase exclusion (spec
 * scan-orchestration-pi: pi coverage). */
const piDecidedWithoutCall = (scan: GroupScan): boolean =>
  scan.piReason === "file-excluded";

/** True when every stream of the group finished (Pi may be decided without
 * a call). Evaluated per group so `complete()` stays O(streams) instead of
 * re-scanning every recorded group on each call. */
const isGroupComplete = (
  streams: readonly DetectorId[],
  completed: ReadonlyMap<DetectorId, StreamStatus>,
  piDecided: boolean,
): boolean =>
  streams.every(
    (id) => completed.get(id) === "checked" || (id === "pi" && piDecided),
  );

const recordPiStatus = (
  scan: GroupScan,
  counters: ReadonlyMap<DetectorId, Counter>,
  statuses: Map<DetectorId, StreamStatus>,
  files: number,
): void => {
  if (scan.piStatus === undefined || scan.perStream.has("pi")) return;
  const counter = counters.get("pi");
  if (counter === undefined) return;
  const status: StreamStatus =
    scan.piStatus === "checked"
      ? "checked"
      : scan.piStatus === "error"
        ? "error"
        : "skipped";
  updateGroupStatus(scan.group, counter, statuses, "pi", status, files);
};

const completeGroup = (
  scan: GroupScan,
  streams: readonly DetectorId[],
  counters: ReadonlyMap<DetectorId, Counter>,
  groupStatuses: Map<string, Map<DetectorId, StreamStatus>>,
  piDecided: Set<string>,
  state: TrackerState,
  emit: () => ScanProgress,
): ScanProgress => {
  const key = scan.group.canonical.path;
  const files = scan.group.paths.length;
  const statuses =
    groupStatuses.get(key) ?? new Map<DetectorId, StreamStatus>();
  const wasComplete = isGroupComplete(streams, statuses, piDecided.has(key));
  for (const [id, status] of scan.perStream) {
    updateGroupStatus(
      scan.group,
      counters.get(id),
      statuses,
      id,
      status,
      files,
    );
  }
  recordPiStatus(scan, counters, statuses, files);
  groupStatuses.set(key, statuses);
  if (piDecidedWithoutCall(scan)) piDecided.add(key);
  const isComplete = isGroupComplete(streams, statuses, piDecided.has(key));
  if (isComplete !== wasComplete) {
    state.done += isComplete ? 1 : -1;
  }
  return emit();
};

export const createProgressTracker = (
  streams: readonly DetectorId[],
  onProgress: ((progress: ScanProgress) => void) | undefined,
): ProgressTracker => {
  const counters = new Map<DetectorId, Counter>(
    streams.map((id) => [id, { checked: 0, skipped: 0, errors: 0 }]),
  );
  const groupStatuses = new Map<string, Map<DetectorId, StreamStatus>>();
  const piDecided = new Set<string>();
  const state: TrackerState = { done: 0, total: 0, phase: "discover" };
  const emit = (): ScanProgress => emitProgress(counters, state, onProgress);

  return {
    enter: (phase) => {
      state.phase = phase;
      return emit();
    },
    begin: (total, readSkipped, files, readErrors = 0) => {
      state.total = total;
      if (files !== undefined) state.files = files;
      for (const counter of counters.values()) {
        counter.skipped += readSkipped;
        counter.errors += readErrors;
      }
      state.phase = "scan";
      return emit();
    },
    complete: (scan) =>
      completeGroup(
        scan,
        streams,
        counters,
        groupStatuses,
        piDecided,
        state,
        emit,
      ),
  };
};
