import type { DedupeGroup, StreamStatus } from "./scan-types.js";

/** The stream status a user sees. A path-only group was never read, so a
 * repo-side detector's `checked` is reported as a skip; an error stays an
 * error. Retry and resume logic keeps the raw status. */
export const reportedStatus = (
  group: Pick<DedupeGroup, "skippedReason">,
  status: StreamStatus,
): StreamStatus =>
  group.skippedReason !== undefined && status === "checked"
    ? "skipped"
    : status;
