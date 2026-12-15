import type { ScanStatus } from "../../api/types.js";

/** Scan lifecycle predicates shared by the header actions and history rows. */

const RESUMABLE_STATUSES: ReadonlySet<ScanStatus> = new Set([
  "stopped-manual",
  "stopped-deadline",
  "failed",
]);

/** A scan in a terminal stopped/failed state can be resumed. */
export const isResumableStatus = (status: ScanStatus): boolean => RESUMABLE_STATUSES.has(status);
