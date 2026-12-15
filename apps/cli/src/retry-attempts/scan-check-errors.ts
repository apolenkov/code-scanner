// The one human-readable line about files a completed scan could not check
// or, under --fail-on-skip, skipped (spec cli-contract "exit codes"):
// counts and error codes only, never a path or file content.

import { compareStrings, type FileVerdict, type ScanOutcome } from "@codescan/core";

import type { Io } from "../exit-code/io.js";

/** Writes one warning when any file has verdict `error`; silent otherwise. */
export const warnCheckErrors = (files: readonly FileVerdict[], io: Io): void => {
  const pairs = files.flatMap((file) =>
    file.verdict === "error" ? [[file.code, 1] as const] : [],
  );
  const counts = new Map(
    Array.from(
      Map.groupBy(pairs, ([code]) => code),
      ([code, group]) => [code, group.length],
    ),
  );
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  if (total === 0) return;
  const codes = [...counts.entries()]
    .sort(([left], [right]) => compareStrings(left, right))
    .map(([code, count]) => `${code}: ${String(count)}`)
    .join(", ");
  io.err(
    `warning: ${String(total)} ${total === 1 ? "file" : "files"} could not be checked (${codes})\n`,
  );
};

/** Writes one warning under --fail-on-skip when a stream skipped a file and
 * returns whether the strict exit code applies. Counts stay per stream:
 * streams may skip different files, so one total would be wrong. */
export const warnSkippedFiles = (
  coverage: ScanOutcome["coverage"],
  failOnSkip: boolean,
  io: Io,
): boolean => {
  if (!failOnSkip) return false;
  const counts = Object.entries(coverage)
    .filter(([, stream]) => stream.skipped > 0)
    .sort(([left], [right]) => compareStrings(left, right))
    .map(([id, stream]) => `${id}: ${String(stream.skipped)}`);
  if (counts.length === 0) return false;
  io.err(`warning: files were skipped (${counts.join(", ")})\n`);
  return true;
};
