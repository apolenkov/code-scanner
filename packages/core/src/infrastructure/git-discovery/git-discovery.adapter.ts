// Discovery over the git-tracked set (spec scan-orchestration:
// "discovery is built only over the git-tracked set", design D5). The
// source of truth is `git ls-files -s -z`: "<mode> <sha> <stage>\t<path>"
// records NUL-terminated. The -z flag disables quoting, so paths with
// spaces, Cyrillic and tabs arrive verbatim. Untracked/ignored files are
// never returned by git — they cannot enter the scan. Symlinks (mode
// 120000) and gitlinks/submodules (160000) stay in the list with their
// mode — the orchestrator gives them verdict
// skipped(symlink)/skipped(submodule).
//
// The exec seam and error classification live in git-exec.ts; the drift
// primitives (HEAD sha, worktree status) live in git-drift.adapter.ts
// and are re-exported here — this module stays the discovery facade.

import { resolve } from "node:path";

import { BYTE_PATH_PREFIX, type DiscoveredEntry } from "../../application/ports/discovery.port.js";
import type { ExecFileFn } from "./git-exec.js";
import {
  LS_FILES_INVOCATION,
  nodeExecFile,
  RECORD_SEPARATOR,
  runGit,
  unparseableRecord,
} from "./git-exec.js";

export type { DiscoveredEntry } from "../../application/ports/discovery.port.js";
export type { WorktreeStatus } from "./git-drift.adapter.js";
export { gitHeadSha, worktreeStatus } from "./git-drift.adapter.js";
export type { ExecFileFn, ExecFileOptions, ExecOutput, GitDiscoveryErrorCode } from "./git-exec.js";
export { GIT_DISCOVERY_ERROR_CODES, GitDiscoveryError } from "./git-exec.js";

const LS_FILES_ARGS = ["ls-files", "-s", "-z"] as const;
const OCTAL_RADIX = 8;

/** "<mode> <sha> <stage>\t<path>" — sha1/sha256 per the repo format. */
const LS_FILES_RECORD_PATTERN = /^(\d{6}) [0-9a-f]+ \d\t([\s\S]*)$/;

interface ParsedRecord {
  readonly mode: number;
  readonly path: string;
}

const parseRecord = (record: string): ParsedRecord => {
  const match = LS_FILES_RECORD_PATTERN.exec(record);
  if (match === null) {
    throw unparseableRecord("ls-files", record);
  }
  const [, modeText, path] = match;
  return {
    mode: Number.parseInt(modeText ?? "0", OCTAL_RADIX),
    path: path ?? "",
  };
};

const REGULAR_FILE_MODE = 0o10_0000;
const FILE_TYPE_MASK = 0o17_0000;
const isRegular = (mode: number): boolean => (mode & FILE_TYPE_MASK) === REGULAR_FILE_MODE;

/**
 * Tracked files of the repository with git modes. Paths of stages 1–3
 * (unmerged, merge conflict) collapse into one entry — the working copy
 * is scanned once.
 */
// A regular-file stage wins over a symlink/gitlink one: the mode only
// gates those skips, and the read path re-checks the real working-tree
// object (lstat walk, O_NOFOLLOW), so a stale stage-1 symlink mode cannot
// hide a regular working file.
const chosenMode = (records: readonly ParsedRecord[]): number =>
  (records.find((record) => isRegular(record.mode)) ?? records[0])?.mode ?? 0;

export const listTrackedFiles = async (
  repoRoot: string,
  exec: ExecFileFn = nodeExecFile,
): Promise<readonly DiscoveredEntry[]> => {
  const output = await runGit({
    exec,
    repoRoot,
    args: LS_FILES_ARGS,
    invocation: LS_FILES_INVOCATION,
  });
  // Latin-1 keeps each byte distinct while splitting and grouping stages.
  const records = (output.raw ?? Buffer.from(output.stdout))
    .toString("latin1")
    .split(RECORD_SEPARATOR)
    .filter((record) => record.length > 0)
    .map(parseRecord);
  return Array.from(
    Map.groupBy(records, (record) => record.path),
    ([key, group]) => {
      const bytes = Buffer.from(key, "latin1");
      const decoded = bytes.toString();
      // Git forbids a tracked .git component. The reserved label therefore
      // survives path-only manifests without aliasing any tracked file.
      const path = bytes.equals(Buffer.from(decoded))
        ? decoded
        : `${BYTE_PATH_PREFIX}${bytes.toString("hex")}]`;
      return { path, absPath: resolve(repoRoot, path), mode: chosenMode(group) };
    },
  );
};
