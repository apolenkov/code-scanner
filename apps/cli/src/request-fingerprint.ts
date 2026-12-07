// Resume request fingerprints (spec dashboard-history): the snapshot a
// resume must match — enabled streams, the sorted detector id@version
// list and per-field input hashes. Sensitive values (domains, roster,
// custom specs, env) only feed hashes, never the snapshot itself.

import type { Detector, OssTool, PiReviewProvenance } from "@codescan/core";
import type { StreamHashInput } from "@codescan/core";
import {
  compareStrings,
  OSS_TOOLS,
  sha256Hex,
  streamConfigHash,
} from "@codescan/core";
import type {
  PiGateRequestIdentity,
  ScanRequestSnapshot,
} from "@codescan/history";

import type { CentralRun } from "./central-run.js";
import { selectedEnvPairs } from "./request-fingerprint-env.js";
import type { ResolvedInput } from "./scan-input.js";
import type { BuiltDetectors } from "./wire-detectors.js";

export interface RequestFingerprint {
  readonly configHash: string;
  /** The same request hashed as if the classifier gate were absent —
   * what a pre-default build would have recorded. A stored hash equal
   * to this but not to `configHash` is the default-jump drift alone
   * (ADR 0014). Identical to `configHash` whenever no gate resolved. */
  readonly configHashWithoutGate: string;
  readonly detectors: readonly string[];
  readonly request: ScanRequestSnapshot;
}

interface RequestFingerprintOptions {
  readonly ossTools?: readonly OssTool[];
  readonly env: Readonly<Record<string, string | undefined>>;
}

const detectorIdVersion = (detector: Detector): string =>
  detector.version.startsWith(`${detector.id}@`)
    ? detector.version
    : `${detector.id}@${detector.version}`;

const hashJson = (value: unknown): string => sha256Hex(JSON.stringify(value));

/** Stream-set hash — every stream-affecting knob except secrets/env. */
/** Pi cap and batch knobs for the fingerprint, or nothing when unset —
 * absent keys keep legacy hashes byte for byte. */
const piLimitHashInput = (
  config: ResolvedInput["config"],
): Pick<
  StreamHashInput,
  | "piMaxFiles"
  | "piBatchMaxFiles"
  | "piBatchMaxInputTokens"
  | "piWindowTokens"
  | "piThinking"
> => ({
  ...(config.piMaxFiles === undefined ? {} : { piMaxFiles: config.piMaxFiles }),
  ...(config.piThinking === undefined ? {} : { piThinking: config.piThinking }),
  ...(config.piWindowTokens === undefined
    ? {}
    : { piWindowTokens: config.piWindowTokens }),
  ...(config.piBatch && config.piBatchMaxFiles !== undefined
    ? { piBatchMaxFiles: config.piBatchMaxFiles }
    : {}),
  ...(config.piBatch && config.piBatchMaxInputTokens !== undefined
    ? { piBatchMaxInputTokens: config.piBatchMaxInputTokens }
    : {}),
});

/** Gate identity (spec pi-classifier-gate): a change to any of these
 * shifts cache keys and the resume fingerprint. One literal feeds both
 * the hash block and the stored snapshot marker — the two can never
 * disagree about which gate ran. */
const piGateIdentity = (
  resolved: ResolvedInput,
  gateVersion: string | undefined,
): PiGateRequestIdentity | undefined => {
  const gate = resolved.config.piGate;
  return gate === undefined || gateVersion === undefined
    ? undefined
    : {
        url: gate.url,
        model: gate.model,
        threshold: gate.threshold,
        questionsVersion: gateVersion,
        timeoutMs: gate.timeoutMs,
        ...(gate.modelRevision === undefined
          ? {}
          : { modelRevision: gate.modelRevision }),
        ...(gate.routeFingerprint === undefined
          ? {}
          : { routeFingerprint: gate.routeFingerprint }),
      };
};

const requestStreamHash = (
  resolved: ResolvedInput,
  selectedOssTools: readonly OssTool[] | undefined,
  piReviewProvenance: PiReviewProvenance | undefined,
  gateVersion: string | undefined,
): string => {
  const { config } = resolved;
  const gate = piGateIdentity(resolved, gateVersion);
  return streamConfigHash({
    streams: config.streams,
    ...(selectedOssTools === undefined ? {} : { ossTools: selectedOssTools }),
    internalDomains: resolved.internalDomains,
    roster: resolved.roster,
    customSpecs: resolved.customSpecs,
    ...piLimitHashInput(config),
    ...(gate === undefined ? {} : { piGate: gate }),
    ...(piReviewProvenance === undefined ? {} : { piReviewProvenance }),
    ...(config.fioTaskTimeoutMs === undefined
      ? {}
      : { fioTaskTimeoutMs: config.fioTaskTimeoutMs }),
    ...(config.maskEdge === undefined ? {} : { maskEdge: config.maskEdge }),
    maxFileBytes: config.maxFileBytes,
  });
};

/** The non-secret request snapshot — sensitive inputs appear only as
 * per-field sha256 so a drift error can name the field without leaking it. */
const requestSnapshot = (
  resolved: ResolvedInput,
  selectedOssTools: readonly OssTool[] | undefined,
  detectors: readonly string[],
  piReviewProvenance: PiReviewProvenance | undefined,
  gateVersion: string | undefined,
): ScanRequestSnapshot => {
  const { config } = resolved;
  const gate = piGateIdentity(resolved, gateVersion);
  return {
    v: 1,
    streams: [...config.streams].sort(compareStrings),
    ...(selectedOssTools === undefined ? {} : { ossTools: selectedOssTools }),
    ...(gate === undefined ? {} : { piGate: gate }),
    ...(config.piMaxFiles === undefined
      ? {}
      : { piMaxFiles: config.piMaxFiles }),
    // Legacy snapshot fields fixed (ADR 0009): a resume of an older `full`
    // scan compares these literals, as it did for the removed triage mode.
    piMode: "full",
    piTriageThreshold: 0.3,
    ...(piReviewProvenance === undefined ? {} : { piReviewProvenance }),
    maxFileBytes: config.maxFileBytes,
    inputHashes: {
      internalDomains: hashJson(
        [...resolved.internalDomains].sort(compareStrings),
      ),
      roster: hashJson([...resolved.roster].sort(compareStrings)),
      customSpecs: streamConfigHash({
        streams: [],
        internalDomains: [],
        roster: [],
        customSpecs: resolved.customSpecs,
        maxFileBytes: 0,
      }),
    },
    detectors,
  };
};

/** Pi provenance for the fingerprint: the detector's own, or the pinned
 * "unknown" identity so a batch/plain run never resumes into the other. */
const piProvenanceOf = (
  built: BuiltDetectors,
): PiReviewProvenance | undefined => {
  const detector = built.detectors.find((entry) => entry.id === "pi");
  if (detector === undefined) return undefined;
  return (
    detector.piReviewProvenance ?? {
      providerId: "unknown",
      modelId: "unknown",
      modelRevision: "unknown",
      routeFingerprint: "unknown",
      detectorVersion: detector.version,
      contractVersion: "pi-review-v1",
    }
  );
};

/** The versioned request hash for one gate-identity choice — the
 * adapter version string is what folds the gate block in or out. */
const requestConfigHash = (
  resolved: ResolvedInput,
  selectedOssTools: readonly OssTool[] | undefined,
  piReviewProvenance: PiReviewProvenance | undefined,
  gateVersion: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): string =>
  hashJson([
    "code-scanner/request/v3",
    requestStreamHash(
      resolved,
      selectedOssTools,
      piReviewProvenance,
      gateVersion,
    ),
    selectedEnvPairs(resolved, env),
  ]);

/** Builds a safe resume fingerprint; active env values affect only its hash. */
export const buildRequestFingerprint = (
  resolved: ResolvedInput,
  built: BuiltDetectors,
  options: RequestFingerprintOptions,
): RequestFingerprint => {
  const { env, ossTools } = options;
  const selectedOssTools =
    ossTools === undefined
      ? undefined
      : OSS_TOOLS.filter((tool) => ossTools.includes(tool));
  const detectors = built.detectors.map(detectorIdVersion).sort(compareStrings);
  const piReviewProvenance = piProvenanceOf(built);
  return {
    // The adapter's own identity string invalidates cache and resume.
    configHash: requestConfigHash(
      resolved,
      selectedOssTools,
      piReviewProvenance,
      built.piGate?.version,
      env,
    ),
    // A missing adapter version drops the gate block wholesale — the
    // pre-default byte identity, cheap enough to always compute.
    configHashWithoutGate: requestConfigHash(
      resolved,
      selectedOssTools,
      piReviewProvenance,
      undefined,
      env,
    ),
    detectors,
    request: requestSnapshot(
      resolved,
      selectedOssTools,
      detectors,
      piReviewProvenance,
      built.piGate?.version,
    ),
  };
};

/** The central `openScan` record: the one field set shared by the CLI scan
 * and the UI start path; only the UI passes a `deadlineAt`. */
export const centralScanInput = (args: {
  readonly targetDir: string;
  readonly headSha: string | undefined;
  readonly config: Pick<ResolvedInput["config"], "streams" | "reveal">;
  readonly fingerprint: RequestFingerprint;
  readonly startedAt: number;
  readonly deadlineAt?: string | undefined;
}): Parameters<CentralRun["openScan"]>[0] => ({
  targetDir: args.targetDir,
  ...(args.headSha === undefined ? {} : { headSha: args.headSha }),
  streams: args.config.streams,
  configHash: args.fingerprint.configHash,
  reveal: args.config.reveal,
  total: 0,
  startedAt: args.startedAt,
  request: {
    ...args.fingerprint.request,
    ...(args.deadlineAt === undefined ? {} : { deadlineAt: args.deadlineAt }),
  },
});
