// Resolves `pi.pinFromEndpoint` (spec detector-pi-agent-limits, ADR 0023) once, before
// the detectors are built: the pins the endpoint reports replace the config
// section, so provenance, configHash, the cache key and preflight need no
// special case. Anything short of two agreeing probes leaves the run unpinned,
// with one line saying why (no value, key or address in it).

import type {
  CacheStore,
  DeferredCacheStore,
  PiFileConfig,
} from "@codescan/core";
import {
  createDeferredCacheStore,
  piPinsOf,
  piProviderOf,
} from "@codescan/core";
import { piProfileDir, probeEndpointPin } from "@codescan/detectors";

import type { Io } from "../io.js";
import type { PinCheck, ResolvedInput } from "../scan-input.js";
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
  const { pi: _dropped, ...config } = input.config;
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

export const resolveEndpointPin = async (
  input: ResolvedInput,
  io: Io,
  probe: Probe = probeEndpointPin,
): Promise<ResolvedInput> => {
  const pi = input.config.pi;
  if (!isEndpointPin(pi)) {
    return piPinsOf(pi) === undefined
      ? input
      : { ...input, piPinSource: "config" };
  }
  const provider = piProviderOf(input.config.piProvider);
  // Without the provider fields preflight names them; nothing to probe yet.
  if (!input.config.streams.includes("pi") || provider === undefined) {
    return withoutPi(input);
  }
  // A key variable of another stream is refused by preflight; never probe.
  if (isForeignKeyEnv(provider.apiKeyEnv, input.config.customDetectors)) {
    return withoutPi(input);
  }
  const probeInput = { profileDir: piProfileDir(), provider, env: io.env };
  const pin = await probe(probeInput);
  if (!pin.ok) {
    io.err(`pi pin: ${pin.reason}; pi results are not reused between runs\n`);
    return withoutPi(input);
  }
  return {
    ...input,
    config: {
      ...input.config,
      pi: {
        modelRevision: pin.modelRevision,
        routeFingerprint: pin.routeFingerprint,
      },
    },
    piPinSource: "endpoint",
    piPinGuard: () => confirmPin(probe, probeInput, pin),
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
