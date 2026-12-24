// Pi deployment pin from what the model endpoint reports (spec
// detector-pi-agent-limits, ADR 0023). One tiny chat request, twice: the response body
// names the model (`model`) and the server build (`system_fingerprint`), the
// LiteLLM header names the routed deployment (`x-litellm-model-id`). Both probes
// must agree, otherwise the endpoint load-balances or reports nothing stable and
// nothing is pinned. Failure reasons are fixed strings: never a reported value,
// the key or the address.

import { createHash } from "node:crypto";

import type { PiProviderConfig } from "@codescan/core";
import { isMutableAlias, isPinnedIdentity } from "@codescan/core";

import { readCappedBody } from "../../shared/http-body.js";
import { loadPiProfile } from "../pi.adapter.js";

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
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;

interface Target {
  readonly url: string;
  readonly model: string;
}

interface ProbeRequest {
  readonly target: Target;
  readonly apiKey: string;
  readonly fetchImpl: typeof fetch;
}

/** Address and model id of the default provider of the bundled profile. */
const targetOf = async (
  profileDir: string,
  selected: PiProviderConfig,
): Promise<Target | undefined> => {
  try {
    const { settings, models } = await loadPiProfile(profileDir, selected);
    const provider = record(record(models.providers)?.[String(settings.defaultProvider)]);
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
  request: ProbeRequest,
  attemptsLeft: number = PROBE_ATTEMPTS,
): Promise<Response | undefined> => {
  const response = await request
    .fetchImpl(request.target.url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers: {
        authorization: `Bearer ${request.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: request.target.model,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
        temperature: 0,
      }),
    })
    .catch(() => undefined);
  if (response !== undefined) {
    return response;
  }
  return attemptsLeft > 1 ? post(request, attemptsLeft - 1) : undefined;
};

type ProbeBody = { readonly kind: "overflow" } | { readonly kind: "text"; readonly text: unknown };

const readProbeBody = async (response: Response): Promise<ProbeBody> => {
  const overflow = new Error("endpoint probe body too large");
  const text: unknown = await readCappedBody(response, {
    maxBytes: MAX_BODY_BYTES,
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    abortError: () => new Error("endpoint probe body timed out"),
    overflowError: () => overflow,
  }).catch((error: unknown) => (error === overflow ? overflow : undefined));
  return text === overflow ? { kind: "overflow" } : { kind: "text", text };
};

const textField = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

const reportedOf = (response: Response, rawText: unknown): Reported | undefined => {
  const body = record(parseJson(rawText));
  const fingerprint = textField(body?.system_fingerprint);
  const route = textField(response.headers.get("x-litellm-model-id"));
  const model = textField(body?.model);
  return fingerprint !== undefined && route !== undefined && model !== undefined
    ? { model, fingerprint, route }
    : undefined;
};

const missingReportedField = (response: Response, rawText: unknown): string | undefined => {
  const body = record(parseJson(rawText));
  if (textField(body?.system_fingerprint) === undefined) {
    return "the endpoint did not report system_fingerprint";
  }
  if (textField(response.headers.get("x-litellm-model-id")) === undefined) {
    return "the endpoint did not report x-litellm-model-id";
  }
  return textField(body?.model) === undefined ? "the endpoint did not report model" : undefined;
};

const probeOnce = async (request: ProbeRequest): Promise<Reported | string> => {
  const response = await post(request);
  if (response === undefined) {
    return "the endpoint probe request failed";
  }
  if (!response.ok) {
    // Release the connection: the refused body is never read.
    await response.body?.cancel().catch(() => undefined);
    return "the endpoint probe was refused";
  }
  const body = await readProbeBody(response);
  if (body.kind === "overflow") {
    return "the endpoint probe response is too large";
  }
  const reported = reportedOf(response, body.text);
  return (
    reported ?? missingReportedField(response, body.text) ?? "the endpoint did not report model"
  );
};

const probeTwice = async (request: ProbeRequest): Promise<Reported | string> => {
  const first = await probeOnce(request);
  if (typeof first === "string") {
    return first;
  }
  const second = await probeOnce(request);
  if (typeof second === "string") {
    return second;
  }
  return sameReport(first, second)
    ? first
    : "two probes disagreed — the endpoint balances the load, pin manually";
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

const pinFrom = (reported: Reported): EndpointPin => {
  const modelRevision = reported.model;
  const routeFingerprint = routeOf(reported);
  // Joined or hashed, an alias would no longer look like one.
  const aliased = [reported.fingerprint, reported.route].some(isMutableAlias);
  return !aliased && isPinnedIdentity(modelRevision) && isPinnedIdentity(routeFingerprint)
    ? { ok: true, modelRevision, routeFingerprint }
    : fail("the reported identifiers cannot serve as a pin");
};

export const probeEndpointPin = async (input: EndpointPinInput): Promise<EndpointPin> => {
  const { apiKeyEnv } = input.provider;
  const apiKey = input.env[apiKeyEnv];
  if (apiKey === undefined || apiKey === "") {
    return fail(`${apiKeyEnv} is not set, the endpoint cannot be probed`);
  }
  const target = await targetOf(input.profileDir, input.provider);
  if (target === undefined) {
    return fail("the pi profile names no endpoint to probe");
  }
  const reported = await probeTwice({ target, apiKey, fetchImpl: input.fetchImpl ?? fetch });
  return typeof reported === "string" ? fail(reported) : pinFrom(reported);
};
