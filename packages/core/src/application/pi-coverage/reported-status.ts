import type { DetectorId } from "../../domain/baseline/finding-kind.js";
import type { DedupeGroup, GroupScan, StreamStatus } from "../scan-stream-control/scan-types.js";

/** The stream status a user sees. A path-only group was never read, so a
 * repo-side detector's `checked` is reported as a skip; an error stays an
 * error. Retry and resume logic keeps the raw status. */
export const reportedStatus = (
  group: Pick<DedupeGroup, "skippedReason">,
  status: StreamStatus,
): StreamStatus => (group.skippedReason !== undefined && status === "checked" ? "skipped" : status);

// Two-phase groups keep pi's state on piStatus instead of the
// per-stream ledger; not-selected and technical skips count as skipped
// coverage, an error as error.
export const streamStatusOf = (scan: GroupScan, id: DetectorId): StreamStatus | undefined => {
  const status = scan.perStream.get(id);
  if (status !== undefined) {
    return status;
  }
  if (id !== "pi" || scan.piStatus === undefined) {
    return undefined;
  }
  if (scan.piStatus === "checked") return "checked";
  if (scan.piStatus === "error") return "error";
  return "skipped";
};
