// Read phase of the scan pipeline: entries → file reads under the files
// semaphore → sha256 dedupe groups + path-only pseudo-groups + skipped
// verdicts. Split from scan-pipeline.ts (phases compose in
// scan-orchestrator).

import type { FileRef } from "../../domain/baseline/file-item.js";
import type { FileVerdict } from "../../domain/baseline/verdict.js";
import { compareStrings } from "../cache-deferred/compare.js";
import type { DiscoveredEntry } from "../cache-deferred/discovery.port.js";
import type { FileItemResult, ReadFileItemOptions } from "../cache-deferred/file-source.port.js";
import type { DedupeGroup, ScanConfig, ScanDeps } from "../scan-stream-control/scan-types.js";
import { createSemaphore } from "../scan-stream-control/semaphore.js";
import { createStateCell } from "../scan-stream-control/state-cell.js";

/** Reasons a detector may still cover repo-side (gitleaks scans the
 * worktree itself): they become path-only pseudo-groups for detectors
 * declaring scansSkipped. symlink/submodule/untracked have no file
 * content on disk worth checking — they stay pure-skipped. */
const DETECTOR_SKIP_REASONS = new Set(["size", "binary", "encoding"]);

const skippedGroup = (
  entry: DiscoveredEntry,
  reason: NonNullable<DedupeGroup["skippedReason"]>,
): DedupeGroup => {
  const member: FileRef = {
    path: entry.path,
    absPath: entry.absPath,
    mode: entry.mode,
    sha256: "",
    sizeBytes: 0,
  };
  return {
    canonical: member,
    members: [member],
    paths: [entry.path],
    skippedReason: reason,
  };
};

interface ReadBuckets {
  readonly groups: ReadonlyMap<string, readonly FileRef[]>;
  readonly skipped: readonly FileVerdict[];
  readonly skippedGroups: readonly DedupeGroup[];
}

const addSkipped = (state: ReadBuckets, verdict: FileVerdict): ReadBuckets => ({
  ...state,
  skipped: [...state.skipped, verdict],
});

const bucketFailed = (
  state: ReadBuckets,
  result: FileItemResult & { readonly ok: false },
  entry: DiscoveredEntry,
): ReadBuckets => {
  const path = entry.path;
  if ("reason" in result) {
    if (DETECTOR_SKIP_REASONS.has(result.reason)) {
      return {
        ...state,
        skippedGroups: [...state.skippedGroups, skippedGroup(entry, result.reason)],
      };
    }
    return addSkipped(state, {
      path,
      verdict: "skipped",
      reason: result.reason,
      findingIds: [],
    });
  }
  return addSkipped(state, {
    path,
    verdict: "error",
    code: result.error.code,
    findingIds: [],
  });
};

/** The port contract returns a result instead of throwing, but an injected
 * adapter can still throw (sync or via a rejection): one bad read becomes
 * that file's error verdict instead of aborting the whole phase. */
const readOrFail = async (
  source: ScanDeps["fileSource"],
  entry: DiscoveredEntry,
  options: ReadFileItemOptions,
): Promise<FileItemResult> => {
  try {
    return await source.read(entry, options);
  } catch (error) {
    return {
      ok: false,
      error: {
        code: "file-read-failed",
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
};

const bucketOne = (
  state: ReadBuckets,
  result: FileItemResult,
  entry: DiscoveredEntry,
): ReadBuckets => {
  if (!result.ok) {
    return bucketFailed(state, result, entry);
  }
  const file: FileRef = {
    path: entry.path,
    absPath: entry.absPath,
    mode: entry.mode,
    sha256: result.item.sha256,
    sizeBytes: result.item.sizeBytes,
  };
  const sha = result.item.sha256;
  return {
    ...state,
    groups: new Map([...state.groups, [sha, [...(state.groups.get(sha) ?? []), file]]]),
  };
};

/** sha-bucket → DedupeGroup. The canonical is the UTF-16 code-unit-minimum
 * path — locale-free and independent of discovery order, so
 * stableFindingId and resume keys are identical under any permutation
 * or LC_COLLATE. The canonical keeps only the fingerprint + the
 * metadata needed to re-read the file — the decoded text stays out of
 * the group so a persistence event can never carry it. */
const toDedupeGroup = (members: readonly FileRef[]): DedupeGroup => {
  const ordered = [...members].sort((a, b) => compareStrings(a.path, b.path));
  const canonical = ordered.at(0);
  /* v8 ignore next -- bucketOne creates each bucket with its first member. */
  if (canonical === undefined) {
    throw new Error("dedupe group without entries");
  }
  return {
    canonical,
    members: ordered,
    paths: ordered.map((member) => member.path),
  };
};

/** Read-phase verdicts never reach Pi: technical-skip with the reason
 * the run states — file-excluded when Pi runs, pi-disabled otherwise. */
export const withPiSkip = (
  files: readonly FileVerdict[],
  piReason: "file-excluded" | "pi-disabled",
): readonly FileVerdict[] =>
  files.map((file) => ({
    ...file,
    piStatus: "technical-skip" as const,
    piReason,
  }));

const finishRead = (
  state: ReadBuckets,
): {
  readonly groups: readonly DedupeGroup[];
  readonly skipped: readonly FileVerdict[];
} => {
  const byPath = (a: DedupeGroup, b: DedupeGroup): number =>
    compareStrings(a.canonical.path, b.canonical.path);
  const deduped = [...state.groups.values()].map(toDedupeGroup).toSorted(byPath);
  const skippedGroups = state.skippedGroups.toSorted(byPath);
  const skipped = state.skipped.toSorted((a, b) => compareStrings(a.path, b.path));
  return {
    groups: [...deduped, ...skippedGroups],
    skipped,
  };
};

/** Phase A: reads under the files semaphore; sha256 dedupe. */
export const readEntries = async (
  entries: readonly DiscoveredEntry[],
  config: ScanConfig,
  deps: ScanDeps,
): Promise<{
  readonly groups: readonly DedupeGroup[];
  readonly skipped: readonly FileVerdict[];
}> => {
  const filesSem = createSemaphore(config.concurrency.files);
  const readOptions = {
    maxFileBytes: config.maxFileBytes,
    rootDir: config.targetDir,
  };
  const cell = createStateCell<ReadBuckets>({ groups: new Map(), skipped: [], skippedGroups: [] });
  // Bucket each completed read immediately; retaining a results array here
  // would keep every decoded file text alive until the slowest read ends.
  await Promise.all(
    entries.map((entry) =>
      filesSem.run(async () => {
        const result = await readOrFail(deps.fileSource, entry, readOptions);
        cell.set(bucketOne(cell.get(), result, entry));
      }),
    ),
  );
  return finishRead(cell.get());
};
