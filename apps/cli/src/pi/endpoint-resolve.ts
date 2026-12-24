// Resolves `pi.pinFromEndpoint` (spec detector-pi-agent-limits, ADR 0023) once, before
// the detectors are built: the pins the endpoint reports replace the config
// section, so provenance, configHash, the cache key and preflight need no
// special case. Anything short of two agreeing probes leaves the run unpinned,
// with one line saying why (no value, key or address in it).

import type {
  CacheStore,
  DeferredCacheStore,
  PiFileConfig,
  ResolvedScanConfig,
} from "@codescan/core";
import { createDeferredCacheStore, hasPinnedIdentities, piProviderOf } from "@codescan/core";
import { piProfileDir, probeEndpointPin } from "@codescan/detectors";

import type { Io } from "../exit-code/io.js";
import type { PinCheck, ResolvedInput } from "../scan-command/scan-input.js";
import { isForeignKeyEnv } from "./key-env.js";

type Probe = typeof probeEndpointPin;

/** Where the Pi pins came from — never their values (spec detector-pi-agent-limits). */
const PI_PIN_SOURCE_NOTE = {
  endpoint: "pi pins: from endpoint (reported by the model server)",
  config: "pi pins: from --config",
} as const;

/** The preflight line naming the pin source, when there are pins and the pi
 * stream runs. */
export const piPinSourceNote = (input: ResolvedInput): string | undefined =>
  input.piPinSource !== undefined && input.config.streams.includes("pi")
    ? PI_PIN_SOURCE_NOTE[input.piPinSource]
    : undefined;

const isEndpointPin = (pi: PiFileConfig | undefined): boolean =>
  pi !== undefined && "pinFromEndpoint" in pi;

const withoutPi = (input: ResolvedInput): ResolvedInput => {
  const config = Object.fromEntries(
    Object.entries(input.config).filter(([key]) => key !== "pi"),
  ) as unknown as ResolvedScanConfig;
  return { ...input, config };
};

/** The end-of-run check: does the endpoint still report the same pins? */
const confirmPin = async (
  probe: Probe,
  probeInput: Parameters<Probe>[0],
  pin: { readonly modelRevision: string; readonly routeFingerprint: string },
): Promise<PinCheck> => {
  const again = await probe(probeInput);
  if (!again.ok) return { unconfirmed: again.reason };
  return again.modelRevision === pin.modelRevision &&
    again.routeFingerprint === pin.routeFingerprint
    ? "same"
    : "changed";
};

const pinProvider = (input: ResolvedInput) => {
  const provider = piProviderOf(input.config.piProvider);
  if (!input.config.streams.includes("pi") || provider === undefined) return undefined;
  // A key variable of another stream is refused by preflight; never probe.
  if (isForeignKeyEnv(provider.apiKeyEnv, input.config.customDetectors)) return undefined;
  return provider;
};

type PinProbeResult =
  | { readonly kind: "unpinned"; readonly input: ResolvedInput }
  | {
      readonly kind: "pinned";
      readonly input: ResolvedInput;
      readonly pin: { readonly modelRevision: string; readonly routeFingerprint: string };
      readonly probeInput: Parameters<Probe>[0];
    };

const probePin = async (input: ResolvedInput, io: Io, probe: Probe): Promise<PinProbeResult> => {
  const provider = pinProvider(input);
  if (provider === undefined) {
    return { kind: "unpinned", input: withoutPi(input) };
  }
  const probeInput = { profileDir: piProfileDir(), provider, env: io.env };
  const pin = await probe(probeInput);
  if (!pin.ok) {
    io.err(`pi pin: ${pin.reason}; pi results are not reused between runs\n`);
    return { kind: "unpinned", input: withoutPi(input) };
  }
  return {
    kind: "pinned",
    input,
    pin: { modelRevision: pin.modelRevision, routeFingerprint: pin.routeFingerprint },
    probeInput,
  };
};

export const resolveEndpointPin = async (
  input: ResolvedInput,
  io: Io,
  probe: Probe = probeEndpointPin,
): Promise<ResolvedInput> => {
  const pi = input.config.pi;
  if (!isEndpointPin(pi)) {
    return hasPinnedIdentities(pi) ? { ...input, piPinSource: "config" } : input;
  }
  const result = await probePin(input, io, probe);
  if (result.kind !== "pinned") return result.input;
  return {
    ...result.input,
    config: { ...result.input.config, pi: result.pin },
    piPinSource: "endpoint",
    piPinGuard: () => confirmPin(probe, result.probeInput, result.pin),
  };
};

/** After the run: the deferred pi results enter the cache only if the endpoint
 * is confirmed to be the deployment the pins came from (spec detector-pi-agent-limits). */
const settleDeferredCache = async (
  deferred: DeferredCacheStore,
  check: () => Promise<PinCheck>,
  io: Io,
): Promise<void> => {
  const verdict = await check();
  if (verdict === "same") {
    await deferred.commit();
    return;
  }
  deferred.discard();
  // The reason is one of the probe's fixed strings — never a reported value.
  io.err(
    verdict === "changed"
      ? "pi pin: the endpoint reported another deployment at the end of the run; this run's pi results were not cached\n"
      : `pi pin: the endpoint did not confirm the deployment at the end of the run (${verdict.unconfirmed}); this run's pi results were not cached\n`,
  );
};

/** The cache of a run whose pins came from the endpoint: writes wait until
 * `settle` has the end-of-run check. `undefined` for any other run. */
export const pinnedCacheOf = (
  guard: (() => Promise<PinCheck>) | undefined,
  inner: CacheStore,
):
  | {
      readonly cache: CacheStore;
      readonly settle: (io: Io) => Promise<void>;
    }
  | undefined => {
  if (guard === undefined) return undefined;
  const deferred = createDeferredCacheStore(inner);
  return {
    cache: deferred.store,
    settle: (io) => settleDeferredCache(deferred, guard, io),
  };
};
