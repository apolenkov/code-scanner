import type { ScanStatus } from "../api/types.js";

/** A stream counts as stalled after two minutes without progress. */
const STALL_THRESHOLD_MS = 120_000;

/** Streams idle past the threshold, only while the scan is running.
 * A selected stream with no `streamActivity` entry falls back to
 * `sinceAt` — the first `scan`-phase event, else `scan.startedAt` —
 * so a stream that never moved still ages into `stalled`. Without any
 * baseline the stream stays unstalled. */
export const stalledStreams = (
  streamActivity: Readonly<Record<string, number>> | undefined,
  now: number,
  status: ScanStatus,
  streams?: readonly string[],
  sinceAt?: number,
): readonly string[] => {
  if (status !== "running") {
    return [];
  }
  const names = streams ?? Object.keys(streamActivity ?? {});
  return names.filter((stream) => {
    const last = streamActivity?.[stream] ?? sinceAt;
    return last !== undefined && now - last > STALL_THRESHOLD_MS;
  });
};
