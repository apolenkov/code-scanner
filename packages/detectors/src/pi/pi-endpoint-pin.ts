// Pi deployment pin from what the model endpoint reports (spec
// detector-pi-agent-limits, ADR 0023). One tiny chat request, twice: the response body
// names the model (`model`) and the server build (`system_fingerprint`), the
// LiteLLM header names the routed deployment (`x-litellm-model-id`). Both probes
// must agree, otherwise the endpoint load-balances or reports nothing stable and
// nothing is pinned. Failure reasons are fixed strings: never a reported value,
// the key or the address.

import { createHash } from "node:crypto";

import type { PiProviderConfig } from "@codescan/core";
import { isPinnedIdentity } from "@codescan/core";

import { readCappedBody } from "../shared/http-body.js";
import { loadPiProfile } from "./pi.adapter.js";

// The endpoint answers in 1..5 s and sometimes slower, more so under load.
const PROBE_TIMEOUT_MS = 20_000;
const PROBE_ATTEMPTS = 2;
const MAX_PIN_LENGTH = 128;
// A one-token chat completion is a few hundred bytes; anything near this
// cap is not an honest answer.
const MAX_BODY_BYTES = 65_536;

export type EndpointPin =
  | {
      readonly ok: true;
      readonly modelRevision: string;
      readonly routeFingerprint: string;
    }
  | { readonly ok: false; readonly reason: string };

export interface EndpointPinInput {
  /** The bundled pi profile (`settings.json`, `models.json`) — never a
   * repo-local file, so the address cannot be planted by a scanned repository. */
  readonly profileDir: string;
  /** Provider, key variable and model the profile is rendered for. */
  readonly provider: PiProviderConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: typeof fetch;
}

interface Reported {
  readonly model: string;
  readonly fingerprint: string;
  readonly route: string;
}

const fail = (reason: string): EndpointPin => ({ ok: false, reason });

const parseJson = (text: unknown): unknown => {
  try {
    return typeof text === "string" ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
};

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;

interface Target {
  readonly url: string;
  readonly model: string;
}

/** Address and model id of the default provider of the bundled profile. */
const targetOf = async (
  profileDir: string,
  selected: PiProviderConfig,
): Promise<Target | undefined> => {
  try {
    const { settings, models } = await loadPiProfile(profileDir, selected);
    const provider = record(
      record(models.providers)?.[String(settings.defaultProvider)],
    );
    const baseUrl = provider?.baseUrl;
    const model = settings.defaultModel;
    return typeof baseUrl === "string" && typeof model === "string"
      ? { url: `${baseUrl.replace(/\/$/u, "")}/chat/completions`, model }
      : undefined;
  } catch {
    return undefined;
  }
};

/** One chat request, retried once when it fails or times out. */
const post = async (
  target: Target,
  apiKey: string,
  fetchImpl: typeof fetch,
  attemptsLeft: number = PROBE_ATTEMPTS,
): Promise<Response | undefined> => {
  const response = await fetchImpl(target.url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: target.model,
      messages: [{ role: "user", content: "ping" }],
      max_tokens: 1,
      temperature: 0,
    }),
  }).catch(() => undefined);
  return (
    response ??
    (attemptsLeft > 1
      ? post(target, apiKey, fetchImpl, attemptsLeft - 1)
      : undefined)
  );
};

const probeOnce = async (
  target: Target,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<Reported | string> => {
  const response = await post(target, apiKey, fetchImpl);
  if (response === undefined) return "the endpoint probe request failed";
  if (!response.ok) {
    // Release the connection: the refused body is never read.
    await response.body?.cancel().catch(() => undefined);
    return "the endpoint probe was refused";
  }
  const overflow = new Error("endpoint probe body too large");
  const text: unknown = await readCappedBody(response, {
    maxBytes: MAX_BODY_BYTES,
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    abortError: () => new Error("endpoint probe body timed out"),
    overflowError: () => overflow,
  }).catch((error: unknown) => (error === overflow ? overflow : undefined));
  if (text === overflow) return "the endpoint probe response is too large";
  const body = record(parseJson(text));
  const fingerprint = body?.system_fingerprint;
  if (typeof fingerprint !== "string" || fingerprint === "") {
    return "the endpoint did not report system_fingerprint";
  }
  const route = response.headers.get("x-litellm-model-id");
  if (route === null || route === "") {
    return "the endpoint did not report x-litellm-model-id";
  }
  const model = body?.model;
  if (typeof model !== "string" || model === "") {
    return "the endpoint did not report model";
  }
  return { model, fingerprint, route };
};

const sameReport = (a: Reported, b: Reported): boolean =>
  a.model === b.model && a.fingerprint === b.fingerprint && a.route === b.route;

/** A route longer than a pin identifier may be is replaced by its digest. */
const routeOf = (reported: Reported): string => {
  const joined = `${reported.fingerprint}+${reported.route}`;
  return joined.length <= MAX_PIN_LENGTH
    ? joined
    : `ep.${createHash("sha256").update(joined).digest("hex")}`;
};

export const probeEndpointPin = async (
  input: EndpointPinInput,
): Promise<EndpointPin> => {
  const { apiKeyEnv } = input.provider;
  const apiKey = input.env[apiKeyEnv];
  if (apiKey === undefined || apiKey === "") {
    return fail(`${apiKeyEnv} is not set, the endpoint cannot be probed`);
  }
  const target = await targetOf(input.profileDir, input.provider);
  if (target === undefined) {
    return fail("the pi profile names no endpoint to probe");
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const first = await probeOnce(target, apiKey, fetchImpl);
  if (typeof first === "string") return fail(first);
  const second = await probeOnce(target, apiKey, fetchImpl);
  if (typeof second === "string") return fail(second);
  if (!sameReport(first, second)) {
    return fail(
      "two probes disagreed — the endpoint balances the load, pin manually",
    );
  }
  const modelRevision = first.model;
  const routeFingerprint = routeOf(first);
  return isPinnedIdentity(modelRevision) && isPinnedIdentity(routeFingerprint)
    ? { ok: true, modelRevision, routeFingerprint }
    : fail("the reported identifiers cannot serve as a pin");
};
