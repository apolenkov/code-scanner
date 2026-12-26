// The `pi` config section (spec detector-pi-agent): deployment pins and the
// provider, key variable and model of the stream.

/** Where the Pi stream talks to (spec detector-pi-agent): the
 * provider id, the name of the environment variable holding its key and the
 * model id. Trusted `--config` only; there are no defaults. */
export interface PiProviderConfig {
  readonly providerId: string;
  readonly apiKeyEnv: string;
  readonly modelId: string;
  readonly baseUrl: string;
}

/** What the `pi` section declared: any subset, so preflight can name the
 * fields that are missing. */
export type PiProviderFileConfig = Partial<PiProviderConfig>;

export const PI_PROVIDER_FIELDS = ["providerId", "apiKeyEnv", "modelId", "baseUrl"] as const;

/** The operator supplies a service root, never a credential or a documentation host. */
export const validPiBaseUrl = (raw: unknown): raw is string => {
  if (typeof raw !== "string" || !/^https?:\/\/[^/]/iu.test(raw) || /[\s\\?#]/u.test(raw))
    return false;
  const url = URL.parse(raw);
  if (url?.username !== "" || url.password !== "") return false;
  const host = url.hostname.replace(/\.$/u, "");
  if (/(?:^|\.)(?:example\.(?:com|net|org)|example|invalid)$/iu.test(host)) return false;
  return url.protocol === "https:" || host === "127.0.0.1" || host === "[::1]";
};

/** The complete provider settings, `undefined` while a field is missing. */
export const piProviderOf = (
  provider: PiProviderFileConfig | undefined,
): PiProviderConfig | undefined =>
  provider?.providerId === undefined ||
  provider.apiKeyEnv === undefined ||
  provider.modelId === undefined ||
  !validPiBaseUrl(provider.baseUrl)
    ? undefined
    : {
        providerId: provider.providerId,
        apiKeyEnv: provider.apiKeyEnv,
        modelId: provider.modelId,
        baseUrl: provider.baseUrl,
      };

/** Names of the `pi` section fields that are not set. */
export const missingPiProviderFields = (
  provider: PiProviderFileConfig | undefined,
): readonly string[] => PI_PROVIDER_FIELDS.filter((field) => provider?.[field] === undefined);

/** The identity of the Pi deployment a result belongs to: both fields pin
 * the exact bundle (spec detector-pi-agent-limits). */
export interface PiPins {
  /** Model/checkpoint revision — declared by the operator, or the model id
   * the endpoint reports. Its syntax does not attest runtime. */
  readonly modelRevision: string;
  /** Route identity of the serving deployment. */
  readonly routeFingerprint: string;
}

/** Pi deployment pin section (trusted `--config` only — a repo-local file
 * never sets it): operator-declared pins, or `pinFromEndpoint` to take them
 * from what the endpoint reports. A Pi result becomes reusable across runs
 * only when both pins are known (spec detector-pi-agent-limits). */
export type PiFileConfig = PiPins | { readonly pinFromEndpoint: true };

/** The pins of a `pi` section, `undefined` while they are not known yet
 * (`pinFromEndpoint` before the probe, or no section). */
export const piPinsOf = (pi: PiFileConfig | undefined): PiPins | undefined =>
  pi !== undefined && "modelRevision" in pi ? pi : undefined;
