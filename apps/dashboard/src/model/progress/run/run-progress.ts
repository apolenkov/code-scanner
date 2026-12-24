import type { StreamCoverage } from "../../../api/types.js";

/** Settled files per stream and across streams. Settled means the
 * stream produced a verdict for the file: checked, skipped or error. */

const settledOf = (coverage: StreamCoverage): number =>
  coverage.checked + coverage.skipped + coverage.errors;

const clampSettled = (settled: number, total: number): number =>
  !Number.isFinite(settled) || !Number.isFinite(total) || total <= 0
    ? 0
    : Math.min(total, Math.max(0, settled));

/** Overall settled = the minimum settled count across streams,
 * clamped to [0, total]. A finished oss (26/26) with a failed AGW
 * still reports 26 settled instead of 0. */
export const settledOverall = (
  perStream: Readonly<Record<string, StreamCoverage>>,
  totalFiles: number,
): number => {
  const streams = Object.values(perStream);
  if (streams.length === 0) {
    return 0;
  }
  const settledMin = Math.min(...streams.map(settledOf));
  return clampSettled(settledMin, totalFiles);
};

/** Settled count of a single stream, clamped to the same total. */
export const settledForStream = (
  coverage: StreamCoverage | undefined,
  totalFiles: number,
): number => (coverage === undefined ? 0 : clampSettled(settledOf(coverage), totalFiles));
