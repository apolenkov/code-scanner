// Drift primitives (spec dashboard-history-coverage): HEAD sha for
// drift confirmation and the live index/worktree status against the
// tracked path set recorded at scan time. Shares the exec seam with the
// discovery adapter via git-exec.ts.

import { compareStrings } from "../../application/cache-deferred/compare.js";
import type { ExecFileFn } from "./git-exec.js";
import {
  HEAD_SHA_INVOCATION,
  LS_FILES_INVOCATION,
  nodeExecFile,
  noFilterArgs,
  RECORD_SEPARATOR,
  runGit,
  STATUS_INVOCATION,
  unparseableRecord,
} from "./git-exec.js";

/** Bare `ls-files -z` — path set of the index for drift set-diffs. */
const INDEX_PATHS_ARGS = ["ls-files", "-z"] as const;
/** Porcelain v1 -z: verbatim paths, no quoting; untracked files are
 * outside the tracked set and only add noise here. */
const STATUS_ARGS = [
  "status",
  "--porcelain=v1",
  "-z",
  "--untracked-files=no",
  // A submodule's own config could define filters noFilterArgs cannot see.
  "--ignore-submodules=all",
] as const;
/** Status args with the target's filter drivers blanked (see noFilterArgs). */
const statusArgs = async (exec: ExecFileFn, repoRoot: string): Promise<string[]> => [
  ...(await noFilterArgs(exec, repoRoot, STATUS_INVOCATION)),
  ...STATUS_ARGS,
];
const HEAD_SHA_ARGS = ["rev-parse", "--verify", "HEAD"] as const;

/** sha1 (40) or sha256 (64) hex — anything else means rev-parse lied. */
const HEAD_SHA_PATTERN = /^[0-9a-f]{40,64}$/;

/** Porcelain v1 record: "XY <path>" — X index side, Y worktree side,
 * each from the fixed status alphabet (space = unchanged side). */
const STATUS_RECORD_PATTERN = /^([ MTADRCU?!]{2}) ([\s\S]+)$/;
/** Porcelain classes meaning "a stored path's content may differ"
 * (spec dashboard-history-coverage). D is excluded — it owns removed. */
const MODIFIED_STATUS_CODES = new Set(["M", "T", "U", "C", "A"]);
/** Rename/copy records carry a second NUL-separated field — the source
 * path — which must be consumed, not parsed as another record. */
const SECOND_FIELD_STATUS_CODES = new Set(["R", "C"]);

/**
 * HEAD commit sha for drift confirmation, or undefined when it cannot be
 * resolved — not a repository, unborn branch, missing git. Callers treat
 * undefined as "HEAD unknown", never as "unchanged".
 */
export const gitHeadSha = async (
  repoRoot: string,
  exec: ExecFileFn = nodeExecFile,
): Promise<string | undefined> => {
  const output = await runGit({
    exec,
    repoRoot,
    args: HEAD_SHA_ARGS,
    invocation: HEAD_SHA_INVOCATION,
  }).catch(() => undefined);
  const sha = output?.stdout.trim() ?? "";
  return HEAD_SHA_PATTERN.test(sha) ? sha : undefined;
};

/**
 * Drift of the live index/worktree against the tracked path set recorded
 * at scan time. Buckets are disjoint: added/removed own the membership
 * diff (a rename lands as removed + added), modified covers baseline
 * paths whose content may differ (porcelain M/T/U/C/A). Committed content
 * changes keep equal path sets — they surface via `gitHeadSha` instead.
 */
export interface WorktreeStatus {
  /** `index ∖ stored` — paths tracked now that were not at scan time. */
  readonly filesAdded: readonly string[];
  /** `(stored ∖ index) ∪` stored paths deleted in the worktree. */
  readonly filesRemoved: readonly string[];
  /** Stored paths carrying a porcelain M/T/U/C/A status. */
  readonly filesModified: readonly string[];
}

interface StatusClasses {
  /** Paths with D in either status column (index or worktree side). */
  readonly deleted: ReadonlySet<string>;
  /** Paths with a modified-class status (M/T/U/C/A) in either column. */
  readonly changed: ReadonlySet<string>;
}

interface StatusState {
  readonly skipNext: boolean;
  readonly deleted: ReadonlySet<string>;
  readonly changed: ReadonlySet<string>;
}

const isDeletedStatus = (indexCode: string, worktreeCode: string): boolean =>
  indexCode === "D" || worktreeCode === "D";

const isModifiedStatus = (indexCode: string, worktreeCode: string): boolean =>
  MODIFIED_STATUS_CODES.has(indexCode) || MODIFIED_STATUS_CODES.has(worktreeCode);

const hasSecondField = (indexCode: string, worktreeCode: string): boolean =>
  SECOND_FIELD_STATUS_CODES.has(indexCode) || SECOND_FIELD_STATUS_CODES.has(worktreeCode);

const parseStatusRecord = (record: string, state: StatusState): StatusState => {
  const match = STATUS_RECORD_PATTERN.exec(record);
  if (match === null) {
    throw unparseableRecord("status", record);
  }
  const [, xy, path] = match;
  const statusPath = path ?? "";
  const indexCode = xy?.[0] ?? " ";
  const worktreeCode = xy?.[1] ?? " ";
  const skipNext = hasSecondField(indexCode, worktreeCode);
  if (isDeletedStatus(indexCode, worktreeCode)) {
    return { ...state, skipNext, deleted: new Set([...state.deleted, statusPath]) };
  }
  if (isModifiedStatus(indexCode, worktreeCode)) {
    return { ...state, skipNext, changed: new Set([...state.changed, statusPath]) };
  }
  return { ...state, skipNext };
};

const parseStatusStep = (state: StatusState, record: string): StatusState => {
  if (state.skipNext) {
    return { ...state, skipNext: false };
  }
  if (record.length === 0) {
    return state;
  }
  return parseStatusRecord(record, state);
};

const parseStatusOutput = (stdout: string): StatusClasses => {
  const initial: StatusState = { skipNext: false, deleted: new Set(), changed: new Set() };
  const final = stdout.split(RECORD_SEPARATOR).reduce(parseStatusStep, initial);
  return { deleted: final.deleted, changed: final.changed };
};

const targetStatus = async (exec: ExecFileFn, targetDir: string): Promise<StatusClasses> => {
  const [status, prefixOutput] = await Promise.all([
    runGit({
      exec,
      repoRoot: targetDir,
      args: await statusArgs(exec, targetDir),
      invocation: STATUS_INVOCATION,
    }),
    runGit({
      exec,
      repoRoot: targetDir,
      args: ["rev-parse", "--show-prefix"],
      invocation: {
        label: "git rev-parse --show-prefix",
        failureCode: "git-rev-parse-failed",
      },
    }),
  ]);
  // Strip the record terminator only; the target path may contain whitespace.
  const prefix = prefixOutput.stdout.replace(/\n$/, "");
  const relativePaths = (paths: ReadonlySet<string>): ReadonlySet<string> =>
    new Set(
      [...paths].filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length)),
    );
  const parsed = parseStatusOutput(status.stdout);
  return {
    deleted: relativePaths(parsed.deleted),
    changed: relativePaths(parsed.changed),
  };
};

/**
 * Compares the live index and worktree statuses with the stored tracked
 * set. Two plumbing calls share the injected exec seam (args array, env
 * allowlist, no file content ever read — paths and status codes only).
 */
export const worktreeStatus = async (
  repoRoot: string,
  storedPaths: readonly string[],
  exec: ExecFileFn = nodeExecFile,
): Promise<WorktreeStatus> => {
  const indexOutput = await runGit({
    exec,
    repoRoot,
    args: INDEX_PATHS_ARGS,
    invocation: LS_FILES_INVOCATION,
  });
  const { deleted, changed } = await targetStatus(exec, repoRoot);
  const indexPaths = new Set(
    indexOutput.stdout.split(RECORD_SEPARATOR).filter((path) => path.length > 0),
  );
  const stored = new Set(storedPaths);
  const filesAdded = [...indexPaths].filter((path) => !stored.has(path)).sort(compareStrings);
  const filesRemoved = [
    ...new Set([
      ...[...stored].filter((path) => !indexPaths.has(path)),
      ...[...deleted].filter((path) => stored.has(path)),
    ]),
  ].sort(compareStrings);
  const filesModified = [...changed].filter((path) => stored.has(path)).sort(compareStrings);
  return { filesAdded, filesRemoved, filesModified };
};
