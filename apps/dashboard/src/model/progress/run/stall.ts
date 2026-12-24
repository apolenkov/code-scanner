import type { ScanStatus } from "../../../api/types.js";

/** A stream counts as stalled after two minutes without progress. */
const STALL_THRESHOLD_MS = 120_000;

export interface StallLookup {
  readonly streamActivity: Readonly<Record<string, number>> | undefined;
  readonly now: number;
  readonly status: ScanStatus;
  readonly streams?: readonly string[];
  readonly sinceAt?: number;
}

/** Streams idle past the threshold, only while the scan is running.
 * A selected stream with no `streamActivity` entry falls back to
 * `sinceAt` — the first `scan`-phase event, else `scan.startedAt` —
 * so a stream that never moved still ages into `stalled`. Without any
 * baseline the stream is not reported as stalled. */
export const stalledStreams = ({
  streamActivity,
  now,
  status,
  streams,
  sinceAt,
}: StallLookup): readonly string[] => {
  if (status !== "running") {
    return [];
  }
  const names = streams ?? Object.keys(streamActivity ?? {});
  return names.filter((stream) => {
    const last = streamActivity?.[stream] ?? sinceAt;
    return last !== undefined && now - last > STALL_THRESHOLD_MS;
  });
};
