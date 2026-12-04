// Gate default-on resolution (spec pi-classifier-gate "autodetection"):
// the gate is on when a service address is configured AND answers AND —
// for implicit addresses (env/config) — carries a pinned deployment
// revision. Every refusal path is fail-open: the gate simply does not
// exist for the run and every group goes to Pi, with one warning.

import type {
  PiGateStatus,
  PiGateStatusReason,
  ResolvedPiGateConfig,
  ScanFileConfig,
  ScanFlagOverrides,
} from "@codescan/core";
import { hasUserinfoQueryOrFragment, isPinnedIdentity } from "@codescan/core";

import { isLoopbackUrl, safeOrigin } from "./loopback-url.js";
import type { PiGateProbe } from "./pi-gate-probe.js";
import { probePiGate } from "./pi-gate-probe.js";

interface GateResolution {
  /** The gate the run may use — absent means no gate this run. */
  readonly piGate?: ResolvedPiGateConfig;
  readonly status: PiGateStatus;
  /** One-time warnings for the run — never repeated, never secret. */
  readonly notices: readonly string[];
}

interface GateResolutionInput {
  /** Raw CLI flag overrides — the env address is NOT folded in here. */
  readonly flags: ScanFlagOverrides;
  /** Trusted config (a repo-local file is already stripped). */
  readonly file: ScanFileConfig | undefined;
  /** Flag > env > config merge result — the effective gate settings. */
  readonly resolved: ResolvedPiGateConfig | undefined;
  /** `CODE_SCANNER_PI_GATE_URL`, when set and not suppressed. */
  readonly envUrl: string | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly streams: readonly string[];
  readonly probe?: PiGateProbe;
}

type GateSource = "flag" | "env" | "config";

interface GatePin {
  readonly modelRevision: string;
  readonly routeFingerprint: string;
}

const statusOf = (
  reason: PiGateStatusReason,
  resolved: ResolvedPiGateConfig | undefined,
  revision?: string,
): PiGateStatus => ({
  enabled: reason === "enabled",
  reason,
  ...(resolved === undefined
    ? {}
    : { model: resolved.model, threshold: resolved.threshold }),
  ...(revision === undefined ? {} : { revision }),
});

const off = (
  reason: PiGateStatusReason,
  resolved: ResolvedPiGateConfig | undefined,
  notices: readonly string[],
  revision?: string,
): GateResolution => ({
  status: statusOf(reason, resolved, revision),
  notices,
});

/** Both pin fields present and neither a mutable alias — a floating tag
 * attests nothing, so `latest`/`kev-latest`/`unknown` count as unpinned. */
const pinOf = (resolved: ResolvedPiGateConfig): GatePin | undefined => {
  const { modelRevision, routeFingerprint } = resolved;
  return modelRevision !== undefined &&
    routeFingerprint !== undefined &&
    isPinnedIdentity(modelRevision) &&
    isPinnedIdentity(routeFingerprint)
    ? { modelRevision, routeFingerprint }
    : undefined;
};

interface PinSources {
  /** Effective pin — the trusted `--config` pin beats the env pair. */
  readonly pin: GatePin | undefined;
  /** Env-pin input that attests nothing — the unpinned notice folds it
   * into the fix guidance. */
  readonly malformedEnvPin: boolean;
  /** Pin-source warnings — each at most once per run. */
  readonly notices: readonly string[];
}

/** Pin resolution across both trusted channels. The env pair — the
 * ui/serve counterpart of the `--config` pin, equal in attestation —
 * declares the served `<route>@<revision>` via
 * `CODE_SCANNER_PI_GATE_REVISION` + `CODE_SCANNER_PI_GATE_ROUTE`, each a
 * pinned identity by the same source as the config fields; an empty
 * value counts as unset. A half pair or a mutable alias attests nothing
 * (`malformedEnvPin` — reported so it is not mistaken for a deliberate
 * unpinned run). A divergent env pair loses to the config pin with one
 * warning; equal pairs stay silent. */
const pinSources = (
  resolved: ResolvedPiGateConfig,
  env: Readonly<Record<string, string | undefined>>,
): PinSources => {
  const nonEmpty = (raw: string | undefined): string | undefined =>
    raw?.trim() || undefined;
  const envRevision = nonEmpty(env.CODE_SCANNER_PI_GATE_REVISION);
  const envRoute = nonEmpty(env.CODE_SCANNER_PI_GATE_ROUTE);
  const envPin =
    envRevision !== undefined &&
    envRoute !== undefined &&
    isPinnedIdentity(envRevision) &&
    isPinnedIdentity(envRoute)
      ? { modelRevision: envRevision, routeFingerprint: envRoute }
      : undefined;
  const configPin = pinOf(resolved);
  const malformedEnvPin =
    envPin === undefined &&
    (envRevision !== undefined || envRoute !== undefined);
  const notices: string[] = [];
  if (malformedEnvPin) {
    notices.push(
      "warning: CODE_SCANNER_PI_GATE_REVISION and CODE_SCANNER_PI_GATE_ROUTE do not form a pinned revision — both must be set to a pinned identity (mutable aliases do not count); the env pin is ignored",
    );
  }
  if (
    configPin !== undefined &&
    envPin !== undefined &&
    (configPin.modelRevision !== envPin.modelRevision ||
      configPin.routeFingerprint !== envPin.routeFingerprint)
  ) {
    notices.push(
      "warning: the trusted --config pin differs from CODE_SCANNER_PI_GATE_REVISION/CODE_SCANNER_PI_GATE_ROUTE — the config pin wins",
    );
  }
  return { pin: configPin ?? envPin, malformedEnvPin, notices };
};

/** The file text leaves the machine through this address: loopback or
 * https only (same boundary as the flag check and preflight), and never
 * with userinfo/query/fragment: the address is stored in the scan request
 * and an env or config source reaches here without the flag check. */
const gateUrlAllowed = (url: string): boolean => {
  if (hasUserinfoQueryOrFragment(url)) return false;
  if (isLoopbackUrl(url)) return true;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
};

const sourceOf = (input: GateResolutionInput): GateSource =>
  input.flags.piGateUrl !== undefined
    ? "flag"
    : input.envUrl !== undefined
      ? "env"
      : "config";

/** Implicit addresses never opt the run into an unattested deployment:
 * without both pin fields the gate stays off (loud, once). A malformed
 * env pair folds into the fix guidance instead of a second warning. */
const unpinnedOff = (
  resolved: ResolvedPiGateConfig,
  source: GateSource,
  malformedEnvPin: boolean,
): GateResolution => {
  const where =
    source === "env" ? "CODE_SCANNER_PI_GATE_URL" : "the trusted config";
  const fix = malformedEnvPin
    ? "CODE_SCANNER_PI_GATE_REVISION and CODE_SCANNER_PI_GATE_ROUTE must both be set to a pinned identity (mutable aliases do not count)"
    : "pin it via trusted --config piGate.modelRevision + piGate.routeFingerprint or CODE_SCANNER_PI_GATE_REVISION + CODE_SCANNER_PI_GATE_ROUTE";
  return off("unpinned", resolved, [
    `warning: the classifier gate address came from ${where} without a pinned revision — ${fix}; every file goes to pi`,
  ]);
};

/** The pin enters the run's gate config no matter which trusted channel
 * declared it — the request identity (streamConfigHash, the stored
 * piGate block) covers an env pin exactly like a config one. */
const withPin = (
  resolved: ResolvedPiGateConfig,
  pin: GatePin | undefined,
): ResolvedPiGateConfig =>
  pin === undefined
    ? resolved
    : {
        ...resolved,
        modelRevision: pin.modelRevision,
        routeFingerprint: pin.routeFingerprint,
      };

/** Reported as the revision of an unpinned gate. The served `run` is
 * network input: a service may reflect anything into it — including the
 * bearer token — and a syntax check cannot tell a revision from a token,
 * so without an operator pin nothing served is persisted in status,
 * report or history. */
const UNATTESTED_REVISION = "<unattested>";

/** Compare the served deployment card against the pin — or, for an
 * explicit flag address without one, enable the gate unattested. */
const verifyServed = (
  resolved: ResolvedPiGateConfig,
  pin: GatePin | undefined,
  servedRun: string | undefined,
  notices: readonly string[],
): GateResolution => {
  if (pin === undefined) {
    return {
      piGate: resolved,
      status: statusOf("enabled", resolved, UNATTESTED_REVISION),
      notices: [
        ...notices,
        "warning: the classifier gate runs without a pinned revision (--pi-gate-url) — pin it via trusted --config piGate.modelRevision + piGate.routeFingerprint or CODE_SCANNER_PI_GATE_REVISION + CODE_SCANNER_PI_GATE_ROUTE",
      ],
    };
  }
  // The pin attests one deployment: route@revision must be exactly the
  // served `run` of the requested model.
  if (servedRun !== `${pin.routeFingerprint}@${pin.modelRevision}`) {
    return off(
      "pin-mismatch",
      resolved,
      [
        ...notices,
        "warning: the classifier gate deployment does not match the pinned revision — the gate is off; every file goes to pi",
      ],
      pin.modelRevision,
    );
  }
  return {
    piGate: resolved,
    status: statusOf("enabled", resolved, pin.modelRevision),
    notices,
  };
};

/** Probe the service and compare the served deployment against the pin. */
const probeAndVerify = async (
  input: GateResolutionInput,
  resolved: ResolvedPiGateConfig,
  pin: GatePin | undefined,
  notices: readonly string[],
): Promise<GateResolution> => {
  const probe = input.probe ?? probePiGate;
  const answer = await probe(resolved.url, {
    ...(input.env.CODE_SCANNER_PI_GATE_TOKEN === undefined
      ? {}
      : { token: input.env.CODE_SCANNER_PI_GATE_TOKEN }),
  });
  if (answer.status !== "up") {
    return off(
      "probe-failed",
      resolved,
      [
        ...notices,
        `warning: the classifier gate at ${safeOrigin(resolved.url)} did not answer — every file goes to pi`,
      ],
      pin?.modelRevision,
    );
  }
  const servedRun = answer.models?.find(
    (card) => card.name === resolved.model,
  )?.run;
  return verifyServed(resolved, pin, servedRun, notices);
};

export const resolvePiGateDefault = async (
  input: GateResolutionInput,
): Promise<GateResolution> => {
  const { resolved } = input;
  // `--no-pi-gate` is unconditional; a trusted `piGate: false` drops only
  // implicit addresses — an explicit --pi-gate-url still wins (flag >
  // file), so the opt-out applies only when no flag address exists.
  if (
    input.flags.noPiGate === true ||
    (input.file?.piGate === false && input.flags.piGateUrl === undefined)
  ) {
    return off("opt-out", resolved, []);
  }
  if (resolved === undefined) {
    return off("no-address", undefined, []);
  }
  const {
    pin,
    malformedEnvPin,
    notices: pinNotices,
  } = pinSources(resolved, input.env);
  if (!input.streams.includes("pi")) {
    return off("no-pi", resolved, pinNotices, pin?.modelRevision);
  }
  if (!gateUrlAllowed(resolved.url)) {
    return off("invalid-url", resolved, [
      ...pinNotices,
      "warning: the classifier gate address is not a valid loopback/https URL without userinfo, query or fragment — the gate is off",
    ]);
  }
  const source = sourceOf(input);
  if (source !== "flag" && pin === undefined) {
    return unpinnedOff(resolved, source, malformedEnvPin);
  }
  return probeAndVerify(input, withPin(resolved, pin), pin, pinNotices);
};
