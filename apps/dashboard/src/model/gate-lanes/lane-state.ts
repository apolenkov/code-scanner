/** Per-tool state read from the stream counters — never from the
 * scan status, so a finished oss (26/26) reads `done` while the scan
 * still runs. */

export type LaneStatus =
  "waiting" | "running" | "stalled" | "done" | "failed" | "done-with-errors" | "stopped-short";

export interface LaneInput {
  readonly settled: number;
  readonly total: number;
  readonly checked: number;
  readonly errors: number;
  readonly stalled: boolean;
  readonly terminal?: boolean;
}

const isShort = (input: LaneInput): boolean =>
  input.terminal === true && input.settled < input.total;

const isPartial = (input: LaneInput): boolean => input.total > 0 && input.settled < input.total;

const terminalStatus = (input: LaneInput): LaneStatus => {
  if (input.errors <= 0) {
    return "done";
  }
  return input.checked <= 0 ? "failed" : "done-with-errors";
};

/** One tool state from its counters plus the stall flag. */
export const laneStatusOf = (input: LaneInput): LaneStatus => {
  if (input.stalled) {
    return "stalled";
  }
  if (isShort(input)) {
    return "stopped-short";
  }
  if (input.settled <= 0) {
    return "waiting";
  }
  if (isPartial(input)) {
    return "running";
  }
  return terminalStatus(input);
};
