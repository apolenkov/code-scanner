import type { GateDto, RunOutcomeInput } from "../api-wire.js";
import type { StreamCoverage } from "./scan-types.js";

/** Settled files per stream and across streams. Settled means the
 * stream produced a verdict for the file: checked, skipped or error. */

const settledOf = (coverage: StreamCoverage): number =>
  coverage.checked + coverage.skipped + coverage.errors;

const clampSettled = (settled: number, total: number): number =>
  !Number.isFinite(settled) || !Number.isFinite(total) || total <= 0
    ? 0
    : Math.min(total, Math.max(0, settled));

/** Overall settled = the minimum settled count across streams,
 * clamped to [0, total]. A finished oss (26/26) with a failed gateway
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

/** Old skip rows may still be present while the retry owns those files.
 * Remove only the overlap, preserving ordinary detector skips and errors. */
export const settledCoverage = (
  input: {
    readonly perStream: Readonly<Record<string, StreamCoverage>>;
    readonly gates?: Readonly<Record<string, GateDto>> | undefined;
  },
  total: number,
): Readonly<Record<string, StreamCoverage>> => {
  if (input.gates === undefined) return input.perStream;
  return Object.fromEntries(
    Object.entries(input.perStream).map(([stream, counts]) => {
      const gate = input.gates?.[stream];
      if (
        gate === undefined ||
        counts.skipped === 0 ||
        (gate.state === "running" && gate.activeRetry !== true)
      )
        return [stream, counts];
      const pending = Math.max(0, gate.pendingFiles - gate.errors);
      const room = Math.max(0, total - pending - counts.checked - counts.errors);
      return [stream, { ...counts, skipped: Math.min(room, counts.skipped) }];
    }),
  );
};

export const activeCoverage = (
  coverage: Readonly<Record<string, StreamCoverage>>,
  gates: Readonly<Record<string, GateDto>> | undefined,
  selected: readonly string[] = [],
): Readonly<Record<string, StreamCoverage>> => {
  // A selected stream without counters has not established any settled files.
  const counters = new Map(Object.entries(coverage));
  for (const stream of selected) {
    if (!counters.has(stream)) counters.set(stream, { checked: 0, skipped: 0, errors: 0 });
  }
  const entries = [...counters];
  const retries = entries.filter(([name]) => gates?.[name]?.activeRetry === true);
  if (retries.length > 0) return Object.fromEntries(retries);
  const active = entries.filter(([name]) => gates?.[name]?.state !== "skipped");
  return Object.fromEntries(active.length === 0 ? entries : active);
};

export const progressCounts = (input: RunOutcomeInput): { waiting: number; settled: number } => {
  const coverage = settledCoverage(
    { perStream: input.coverage, gates: input.gates },
    input.totalFiles,
  );
  const current = activeCoverage(
    coverage,
    input.gates,
    input.legacySummary === true ? undefined : input.selected,
  );
  const waiting = Math.max(
    0,
    ...Object.values(input.gates ?? {})
      .filter((gate) => gate.state !== "skipped")
      .map((gate) => gate.pendingFiles - gate.errors),
  );
  const settled = settledOverall(current, input.totalFiles);
  return { waiting, settled };
};
