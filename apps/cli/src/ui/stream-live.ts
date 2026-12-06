// Live probes for `GET /api/streams?check=1` (spec dashboard-history
// "live checks"): one minimal authed AGW call through the existing client
// and the classifier gate status through the existing default resolution. No new
// HTTP client, no copied auth logic, no secrets in reasons.

import {
  DEFAULT_PI_GATE_MODEL,
  DEFAULT_PI_GATE_THRESHOLD,
  DEFAULT_PI_GATE_TIMEOUT_MS,
  type GateCheckStatus,
} from "@codescan/core";
import {
  AGW_BASE_URL_ENV,
  AGW_ERR,
  AgwError,
  evaluateWithAgw,
} from "@codescan/detectors";

import { resolvePiGateDefault } from "../pi/gate-default.js";
import type { PiGateProbe } from "../pi/gate-probe.js";
import { probePiGate } from "../pi/gate-probe.js";

/** Outcome of the minimal AGW ping (text "ping"). */
export type AgwPingResult = "ok" | "auth" | "unreachable";

export type AgwPing = () => Promise<AgwPingResult>;

const AGW_PING_DEADLINE_MS = 15_000;
const AGW_PING_POLLS = 5;
const AGW_PING_INTERVAL_MS = 500;

/** Short revision hash shown in the UI — never a token or URL. */
const SHORT_REVISION_LENGTH = 12;

const shortRevision = (revision: string): string =>
  revision.slice(0, SHORT_REVISION_LENGTH);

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

const GATE_REASONS: Readonly<Record<string, string>> = {
  enabled: "gate answered",
  "probe-failed": "gate did not answer",
  unpinned: "address without a pinned revision",
  "pin-mismatch": "deployment does not match the pinned revision",
  "opt-out": "gate is turned off",
  "no-pi": "gate needs the pi stream",
  "invalid-url":
    "gate address is not a valid loopback/https URL without userinfo, query or fragment",
};

const GATE_STATES: Readonly<Record<string, GateCheckStatus["state"]>> = {
  enabled: "running",
  "probe-failed": "down",
  unpinned: "unpinned",
  "pin-mismatch": "pin-mismatch",
};

const gateReasonOf = (reason: string): string =>
  GATE_REASONS[reason] ?? "gate has no address";

interface GateQuery {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly envUrl: string | undefined;
  readonly probe: PiGateProbe;
}

/** Resolve-then-map in one place so the returned closure stays small. */
const queryGate = async (query: GateQuery): Promise<GateCheckStatus> => {
  const resolved =
    query.envUrl === undefined
      ? undefined
      : {
          url: query.envUrl,
          model: DEFAULT_PI_GATE_MODEL,
          threshold: DEFAULT_PI_GATE_THRESHOLD,
          timeoutMs: DEFAULT_PI_GATE_TIMEOUT_MS,
        };
  const verdict = await resolvePiGateDefault({
    flags: {},
    file: undefined,
    resolved,
    envUrl: query.envUrl,
    env: query.env,
    streams: ["pi"],
    probe: query.probe,
  });
  const reason = verdict.status.reason;
  const revision = verdict.status.revision;
  return {
    state: GATE_STATES[reason] ?? "off",
    reason: gateReasonOf(reason),
    ...(revision === undefined || revision.startsWith("<")
      ? {}
      : { revision: shortRevision(revision) }),
  };
};

/** Gate status for the New-scan form: existing probe plus existing
 * default resolution, mapped to the four UI states. The bearer token
 * stays in the probe call; the reason carries no URL and no token, and
 * the revision is a short hash at most. */
export const defaultGateStatus = (
  env: Readonly<Record<string, string | undefined>>,
  probe: PiGateProbe = probePiGate,
): (() => Promise<GateCheckStatus>) => {
  const query: GateQuery = {
    env,
    envUrl: env.CODE_SCANNER_PI_GATE_URL?.trim() || undefined,
    probe,
  };
  return () => queryGate(query);
};
