// Live probes for `GET /api/streams?check=1` (spec dashboard-history-preflight
// "live checks"): one minimal authed AGW call through the existing client.
// No new HTTP client, no copied auth logic, no secrets in reasons.

import {
  AGW_BASE_URL_ENV,
  AGW_ERR,
  AgwError,
  evaluateWithAgw,
} from "@codescan/detectors";

/** Outcome of the minimal AGW ping (text "ping"). */
export type AgwPingResult = "ok" | "auth" | "unreachable";

export type AgwPing = () => Promise<AgwPingResult>;

const AGW_PING_DEADLINE_MS = 15_000;
const AGW_PING_POLLS = 5;
const AGW_PING_INTERVAL_MS = 500;

/** One minimal authed call via the existing AGW client. Auth failures
 * surface as "auth"; every other failure (network, timeout, busy) reads
 * as "unreachable" — the service never confirmed the key either way. */
export const defaultAgwPing = (
  env: Readonly<Record<string, string | undefined>>,
  fetchImpl: typeof fetch = fetch,
): AgwPing => {
  const apiKey = env.AGW_API_KEY ?? "";
  const userId = env.AGW_USER_ID ?? "";
  return async () => {
    try {
      await evaluateWithAgw(
        "ping",
        {
          baseUrl: env[AGW_BASE_URL_ENV] ?? "",
          apiKey,
          userId,
          deadlineMs: AGW_PING_DEADLINE_MS,
          pollIntervalMs: AGW_PING_INTERVAL_MS,
          maxPolls: AGW_PING_POLLS,
        },
        fetchImpl,
      );
      return "ok";
    } catch (error) {
      if (error instanceof AgwError && error.code === AGW_ERR.auth) {
        return "auth";
      }
      return "unreachable";
    }
  };
};
