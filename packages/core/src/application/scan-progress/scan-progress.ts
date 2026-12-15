import type { DetectorId, OssTool } from "../../domain/baseline/finding-kind.js";
import { OSS_TOOLS } from "../../domain/baseline/finding-kind.js";
import { sha256Hex } from "../../domain/sha256.js";
import { compareStrings } from "../cache-deferred/compare.js";
import { reportedStatus } from "../pi-coverage/reported-status.js";
import type {
  DedupeGroup,
  GroupScan,
  ScanPhase,
  ScanProgress,
  StreamCoverage,
  StreamStatus,
} from "../scan-stream-control/scan-types.js";
import { createStateCell } from "../scan-stream-control/state-cell.js";

/** Progress accounting and stream-key helpers for runScan resume state. */

/** Canonical stream key inside a resume key / history stream row
 * (`<sha>|<streamKey>`, the StreamKey contract). A non-oss stream
 * keys by its detector id; the `oss` stream keys by its tool subset —
 * `oss:` + sorted unique tools joined `+`. The full set, explicit or
 * absent, collapses to bare `oss`: a historical `sha|oss` key always
 * meant full OSS coverage. `:` is a safe marker — custom detector ids
 * validate to `^[A-Za-z0-9_-]+$` and can never contain one. */
export const streamKeyOf = (stream: DetectorId, ossTools?: readonly OssTool[]): string => {
  if (stream !== "oss") {
    return stream;
  }
  const tools = Array.from(new Set(ossTools ?? OSS_TOOLS)).toSorted(compareStrings);
  const full = tools.length === OSS_TOOLS.length && OSS_TOOLS.every((tool) => tools.includes(tool));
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
  const pathWitness = paths === undefined ? "" : `paths:${pathSetFingerprint(paths)}|`;
  return `${group.canonical.sha256}|${pathWitness}${streamKey}`;
};

/** Stable witness for the exact group path set a path-dependent stream saw. */
export const pathSetFingerprint = (paths: readonly string[]): string =>
  sha256Hex(JSON.stringify(paths.toSorted(compareStrings)));

export interface ResumeKeyParts {
  readonly sha256: string;
  readonly streamKey: string;
}

/** Decodes the content-key grammar shared by history reads and writes. */
export const parseContentResumeKey = (key: string): ResumeKeyParts | undefined => {
  const match = /^([0-9a-f]{64})\|(paths:[0-9a-f]{64}\|)?([^|]+)$/.exec(key);
  const sha256 = match?.[1];
  const streamKey = match?.[3];
  return sha256 === undefined || streamKey === undefined ? undefined : { sha256, streamKey };
};

export interface BeginProgressInput {
  readonly total: number;
  readonly readSkipped: number;
  readonly files?: number;
  readonly readErrors?: number;
}

export interface ProgressTracker {
  /** Enters a phase and emits the snapshot. */
  readonly enter: (phase: ScanPhase) => ScanProgress;
  /** Fixes the group total, books the read-phase skips and read errors
   * for every stream (as coverage does) and enters `scan`.
   * `files` is the file-unit denominator (sum of group paths +
   * read skips); absent on old callers — snapshots then omit it. */
  readonly begin: (input: BeginProgressInput) => ScanProgress;
  /** Records a completed group and emits the snapshot. Per-stream
   * counters advance by the group's path count — file units, as
   * coverage counts them. */
  readonly complete: (scan: GroupScan) => ScanProgress;
}

const zeroCoverage = (): StreamCoverage => ({ checked: 0, skipped: 0, errors: 0 });

/** Snapshots are frozen copies: a consumer may keep any of them and
 * later completions must not reach back into it. */
const emitProgress = (
  state: ProgressState,
  onProgress: ((progress: ScanProgress) => void) | undefined,
): ScanProgress => {
  const perStream = Object.fromEntries(
    [...state.counters].map(([id, counter]) => [id, { ...counter }]),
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

interface ProgressState {
  readonly counters: ReadonlyMap<DetectorId, StreamCoverage>;
  readonly groupStatuses: ReadonlyMap<string, ReadonlyMap<DetectorId, StreamStatus>>;
  readonly piDecided: ReadonlySet<string>;
  readonly done: number;
  readonly total: number;
  readonly phase: ScanPhase;
  readonly files?: number;
}

const bumpCoverage = (
  counter: StreamCoverage,
  status: StreamStatus,
  files: number,
): StreamCoverage => {
  if (status === "checked") return { ...counter, checked: counter.checked + files };
  if (status === "error") return { ...counter, errors: counter.errors + files };
  return { ...counter, skipped: counter.skipped + files };
};

interface StatusUpdateRequest {
  readonly state: ProgressState;
  readonly group: DedupeGroup;
  readonly statuses: ReadonlyMap<DetectorId, StreamStatus>;
  readonly id: DetectorId;
  readonly status: StreamStatus;
  readonly files: number;
}

const updatedCounters = (
  request: StatusUpdateRequest,
  previous: StreamStatus | undefined,
  counter: StreamCoverage | undefined,
): ReadonlyMap<DetectorId, StreamCoverage> => {
  if (counter === undefined || previous === request.status) {
    return request.state.counters;
  }
  const before =
    previous === undefined
      ? counter
      : bumpCoverage(counter, reportedStatus(request.group, previous), -request.files);
  const after = bumpCoverage(before, reportedStatus(request.group, request.status), request.files);
  return new Map([...request.state.counters, [request.id, after]]);
};

const updateTrackedStatus = (
  request: StatusUpdateRequest,
): {
  readonly state: ProgressState;
  readonly statuses: ReadonlyMap<DetectorId, StreamStatus>;
} => {
  const { state, statuses } = request;
  const previous = statuses.get(request.id);
  const counters = updatedCounters(request, previous, state.counters.get(request.id));
  return {
    state: { ...state, counters },
    statuses: new Map([...statuses, [request.id, request.status]]),
  };
};

/** A final Pi decision that needs no Pi call: a read-phase exclusion (spec
 * scan-orchestration-pi: pi coverage). */
const piDecidedWithoutCall = (scan: GroupScan): boolean => scan.piReason === "file-excluded";

/** True when every stream of the group finished (Pi may be decided without
 * a call). Evaluated per group so `complete()` stays O(streams) instead of
 * re-scanning every recorded group on each call. */
const isGroupComplete = (
  streams: readonly DetectorId[],
  completed: ReadonlyMap<DetectorId, StreamStatus>,
  piDecided: boolean,
): boolean => streams.every((id) => completed.get(id) === "checked" || (id === "pi" && piDecided));

const piStreamStatus = (status: NonNullable<GroupScan["piStatus"]>): StreamStatus => {
  if (status === "checked") return "checked";
  if (status === "error") return "error";
  return "skipped";
};

const recordPiStatus = (
  scan: GroupScan,
  state: ProgressState,
  statuses: ReadonlyMap<DetectorId, StreamStatus>,
): {
  readonly state: ProgressState;
  readonly statuses: ReadonlyMap<DetectorId, StreamStatus>;
} => {
  if (scan.piStatus === undefined || scan.perStream.has("pi")) return { state, statuses };
  if (!state.counters.has("pi")) return { state, statuses };
  return updateTrackedStatus({
    state,
    group: scan.group,
    statuses,
    id: "pi",
    status: piStreamStatus(scan.piStatus),
    files: scan.group.paths.length,
  });
};

const foldPerStream = (
  scan: GroupScan,
  state: ProgressState,
  statuses: ReadonlyMap<DetectorId, StreamStatus>,
): {
  readonly state: ProgressState;
  readonly statuses: ReadonlyMap<DetectorId, StreamStatus>;
} =>
  [...scan.perStream].reduce(
    (acc, [id, status]) =>
      updateTrackedStatus({
        state: acc.state,
        group: scan.group,
        statuses: acc.statuses,
        id,
        status,
        files: scan.group.paths.length,
      }),
    { state, statuses },
  );

const completeGroup = (
  scan: GroupScan,
  streams: readonly DetectorId[],
  state: ProgressState,
): ProgressState => {
  const key = scan.group.canonical.path;
  const statuses = state.groupStatuses.get(key) ?? new Map<DetectorId, StreamStatus>();
  const wasComplete = isGroupComplete(streams, statuses, state.piDecided.has(key));
  const folded = foldPerStream(scan, state, statuses);
  const withPi = recordPiStatus(scan, folded.state, folded.statuses);
  const piDecided = piDecidedWithoutCall(scan)
    ? new Set([...withPi.state.piDecided, key])
    : withPi.state.piDecided;
  const isComplete = isGroupComplete(streams, withPi.statuses, piDecided.has(key));
  return {
    ...withPi.state,
    groupStatuses: new Map([...withPi.state.groupStatuses, [key, withPi.statuses]]),
    piDecided,
    done: withPi.state.done + Number(isComplete) - Number(wasComplete),
  };
};

const beginState = (state: ProgressState, input: BeginProgressInput): ProgressState => {
  const counters = new Map(
    [...state.counters].map(([id, counter]) => [
      id,
      {
        ...counter,
        skipped: counter.skipped + input.readSkipped,
        errors: counter.errors + (input.readErrors ?? 0),
      },
    ]),
  );
  return {
    ...state,
    total: input.total,
    phase: "scan",
    counters,
    ...(input.files === undefined ? {} : { files: input.files }),
  };
};

export const createProgressTracker = (
  streams: readonly DetectorId[],
  onProgress: ((progress: ScanProgress) => void) | undefined,
): ProgressTracker => {
  const cell = createStateCell<ProgressState>({
    counters: new Map(streams.map((id) => [id, zeroCoverage()])),
    groupStatuses: new Map(),
    piDecided: new Set(),
    done: 0,
    total: 0,
    phase: "discover",
  });
  const emit = (): ScanProgress => emitProgress(cell.get(), onProgress);
  return {
    enter: (phase) => {
      cell.set({ ...cell.get(), phase });
      return emit();
    },
    begin: (input) => {
      cell.set(beginState(cell.get(), input));
      return emit();
    },
    complete: (scan) => {
      const next = completeGroup(scan, streams, cell.get());
      cell.set(next);
      return emitProgress(next, onProgress);
    },
  };
};
