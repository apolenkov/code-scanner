// Two-stage availability probe for the classifier gate (spec
// pi-classifier-gate "autodetection"): `GET {base}/health`, and when that
// is not a 2xx, `GET {base}/v1/models` with the bearer token — one
// attempt, a two-second deadline each. The probe answers availability
// only; it never logs the URL verbatim and sends the token to the model
// list alone, never to /health.

import { isRecord } from "@codescan/core";
import { piGateServiceUrl } from "@codescan/detectors";

/** One `/v1/models` entry — `run` attests the served deployment. */
interface PiGateModelCard {
  readonly name?: string;
  readonly run?: string;
}

export type PiGateProbeResult =
  | {
      readonly status: "up";
      /** Model cards when `/v1/models` answered — absent otherwise. */
      readonly models?: readonly PiGateModelCard[];
    }
  | { readonly status: "down" };

export type PiGateProbe = (
  base: string,
  options?: { readonly token?: string; readonly fetchImpl?: typeof fetch },
) => Promise<PiGateProbeResult>;

const PROBE_TIMEOUT_MS = 2000;

const get = async (
  fetchImpl: typeof fetch,
  url: string,
  token?: string,
): Promise<Response | undefined> => {
  try {
    return await fetchImpl(url, {
      redirect: "error",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      ...(token === undefined
        ? {}
        : { headers: { authorization: `Bearer ${token}` } }),
    });
  } catch {
    return undefined;
  }
};

/** Tolerant model-card parse — anything that is not a list of records
 * yields no cards (a pin check against an unreadable list must not
 * crash, it simply cannot match). */
const cardsOf = async (
  response: Response,
): Promise<readonly PiGateModelCard[]> => {
  const text = await response.text();
  const parsed = ((): unknown => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  })();
  const models = isRecord(parsed) ? parsed.models : undefined;
  if (!Array.isArray(models)) return [];
  const cards: PiGateModelCard[] = [];
  for (const entry of models) {
    if (!isRecord(entry)) continue;
    cards.push({
      ...(typeof entry.name === "string" ? { name: entry.name } : {}),
      ...(typeof entry.run === "string" ? { run: entry.run } : {}),
    });
  }
  return cards;
};

export const probePiGate: PiGateProbe = async (base, options = {}) => {
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const health = await get(fetchImpl, piGateServiceUrl(base, "/health"));
    if (health?.ok === true) {
      const models = await get(
        fetchImpl,
        piGateServiceUrl(base, "/v1/models"),
        options.token,
      );
      return models?.ok === true
        ? { status: "up", models: await cardsOf(models) }
        : { status: "up" };
    }
    const models = await get(
      fetchImpl,
      piGateServiceUrl(base, "/v1/models"),
      options.token,
    );
    return models?.ok === true
      ? { status: "up", models: await cardsOf(models) }
      : { status: "down" };
  } catch {
    // An unparseable base or a body read failure is "did not answer".
    return { status: "down" };
  }
};
