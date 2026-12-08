// The one human-readable line about files a completed scan could not check
// or, under --fail-on-skip, skipped (spec cli-contract "exit codes"):
// counts and error codes only, never a path or file content.

import {
  compareStrings,
  type FileVerdict,
  type ScanOutcome,
} from "@codescan/core";

import type { Io } from "./io.js";

/** Writes one warning when any file has verdict `error`; silent otherwise. */
export const warnCheckErrors = (
  files: readonly FileVerdict[],
  io: Io,
): void => {
  const counts = new Map<string, number>();
  for (const file of files) {
    if (file.verdict !== "error") continue;
    counts.set(file.code, (counts.get(file.code) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  if (total === 0) return;
  const codes = [...counts.entries()]
    .sort(([left], [right]) => compareStrings(left, right))
    .map(([code, count]) => `${code}: ${count}`)
    .join(", ");
  io.err(
    `warning: ${total} ${total === 1 ? "file" : "files"} could not be checked (${codes})\n`,
  );
};

/** Writes one warning under --fail-on-skip when a stream skipped a file and
 * returns whether the strict exit code applies. The count is the largest
 * per-stream skip tally — a file is counted once, not once per stream. */
export const warnSkippedFiles = (
  coverage: ScanOutcome["coverage"],
  failOnSkip: boolean,
  io: Io,
): boolean => {
  if (!failOnSkip) return false;
  const skipped = Math.max(
    0,
    ...Object.values(coverage).map((stream) => stream.skipped),
  );
  if (skipped === 0) return false;
  io.err(
    `warning: ${skipped} ${skipped === 1 ? "file was" : "files were"} skipped\n`,
  );
  return true;
};
