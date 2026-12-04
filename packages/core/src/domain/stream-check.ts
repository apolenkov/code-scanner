// Shared stream-check wording and verdict shapes (spec dashboard-history
// "live checks"): one source for the human reason phrases so the server
// verdict and the dashboard dictionary cannot drift apart.

/** Verdict of one stream check: `ok` stays selectable (`ok`/`unknown`). */
export type StreamCheckState = "ok" | "unavailable" | "unknown";

export interface StreamCheckVerdict {
  readonly ok: boolean;
  readonly state: StreamCheckState;
  readonly reason?: string;
  readonly checkedAt: number;
}

/** Availability of the Kev classifier gate beside the pi stream. */
export type GateCheckState =
  "running" | "down" | "off" | "unpinned" | "pin-mismatch";

export interface GateCheckStatus {
  readonly state: GateCheckState;
  readonly reason: string;
  readonly revision?: string;
}

/** AGW refused the key: access was removed or the key expired. */
export const AGW_AUTH_WHAT = "rejected the credentials";

/** Second half of the shared rejection phrase (no subject inside). */
export const AGW_AUTH_WHY = "access may have been removed or the key expired";

/** Single source of the full AGW rejection sentence. */
export const AGW_AUTH_REJECTED_REASON = `Anonymization gateway ${AGW_AUTH_WHAT} — ${AGW_AUTH_WHY}`;

/** AGW host unreachable: network, VPN or timeout. */
export const AGW_UNREACHABLE_REASON =
  "Could not reach the anonymization gateway";

/** No AGW key configured in the server environment. */
export const AGW_NO_KEY_REASON = "No anonymization gateway key is set";

/** Pi passed local checks but no cheap live call exists. */
export const PI_UNKNOWN_REASON =
  "Pi is installed but a live answer is only confirmed when a scan runs";
