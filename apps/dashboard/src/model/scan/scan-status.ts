import { isTerminalStatus } from "../../api/contract/dashboard-api.js";
import type { ApiScanDetail, ScanStatus } from "../../api/types.js";
import { activeRetry } from "../progress/gate-lanes.js";

/** Scan lifecycle predicates shared by the header actions and history rows. */

const RESUMABLE_STATUSES: ReadonlySet<ScanStatus> = new Set([
  "stopped-manual",
  "stopped-deadline",
  "failed",
]);

/** A scan in a terminal stopped/failed state can be resumed. */
export const isResumableStatus = (status: ScanStatus): boolean => RESUMABLE_STATUSES.has(status);

/** Only legacy responses need lifecycle and job fields to establish liveness. */
export const hasLiveJob = (scan: ApiScanDetail): boolean => {
  if (scan.outcome !== undefined) return scan.outcome.kind === "running";
  return (
    scan.activeJob !== null ||
    activeRetry(scan.gates) !== undefined ||
    (!isTerminalStatus(scan.status) && scan.interrupted !== true)
  );
};
