// Resume request fingerprints (spec dashboard-history-resume): the snapshot a
// resume must match — enabled streams, the sorted detector id@version
// list and per-field input hashes. Sensitive values (domains, roster,
// custom specs, env) only feed hashes, never the snapshot itself.

import type { Detector, OssTool, PiReviewProvenance } from "@codescan/core";
import type { StreamHashInput } from "@codescan/core";
import { compareStrings, OSS_TOOLS, sha256Hex, streamConfigHash } from "@codescan/core";
import type { ScanRequestSnapshot } from "@codescan/history";

import type { CentralRun } from "../central/run.js";
import type { ResolvedInput } from "../scan-command/scan-input.js";
import type { BuiltDetectors } from "../stream-activity/wire-detectors.js";
import { selectedEnvPairs } from "./request-fingerprint-env.js";

export interface RequestFingerprint {
  readonly configHash: string;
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

type PiLimitHashInput = Pick<
  StreamHashInput,
  "piMaxFiles" | "piBatchMaxFiles" | "piBatchMaxInputTokens" | "piWindowTokens" | "piThinking"
>;

const batchLimitHashInput = (config: ResolvedInput["config"]): PiLimitHashInput => {
  if (!config.piBatch) return {};
  return {
    ...(config.piBatchMaxFiles === undefined ? {} : { piBatchMaxFiles: config.piBatchMaxFiles }),
    ...(config.piBatchMaxInputTokens === undefined
      ? {}
      : { piBatchMaxInputTokens: config.piBatchMaxInputTokens }),
  };
};

/** Stream-set hash — every stream-affecting knob except secrets/env. */
/** Pi cap and batch knobs for the fingerprint, or nothing when unset —
 * absent keys keep legacy hashes byte for byte. */
const piLimitHashInput = (config: ResolvedInput["config"]): PiLimitHashInput => ({
  ...(config.piMaxFiles === undefined ? {} : { piMaxFiles: config.piMaxFiles }),
  ...(config.piThinking === undefined ? {} : { piThinking: config.piThinking }),
  ...(config.piWindowTokens === undefined ? {} : { piWindowTokens: config.piWindowTokens }),
  ...batchLimitHashInput(config),
});

interface StreamHashInputArgs {
  readonly resolved: ResolvedInput;
  readonly selectedOssTools: readonly OssTool[] | undefined;
  readonly piReviewProvenance: PiReviewProvenance | undefined;
}

const requestStreamHash = ({
  resolved,
  selectedOssTools,
  piReviewProvenance,
}: StreamHashInputArgs): string => {
  const { config } = resolved;
  return streamConfigHash({
    streams: config.streams,
    ...(selectedOssTools === undefined ? {} : { ossTools: selectedOssTools }),
    internalDomains: resolved.internalDomains,
    roster: resolved.roster,
    customSpecs: resolved.customSpecs,
    ...piLimitHashInput(config),
    ...(piReviewProvenance === undefined ? {} : { piReviewProvenance }),
    ...(config.fioTaskTimeoutMs === undefined ? {} : { fioTaskTimeoutMs: config.fioTaskTimeoutMs }),
    ...(config.maskEdge === undefined ? {} : { maskEdge: config.maskEdge }),
    maxFileBytes: config.maxFileBytes,
  });
};

interface RequestSnapshotArgs {
  readonly resolved: ResolvedInput;
  readonly selectedOssTools: readonly OssTool[] | undefined;
  readonly detectors: readonly string[];
  readonly piReviewProvenance: PiReviewProvenance | undefined;
}

const inputHashesOf = (resolved: ResolvedInput): ScanRequestSnapshot["inputHashes"] => ({
  internalDomains: hashJson([...resolved.internalDomains].sort(compareStrings)),
  roster: hashJson([...resolved.roster].sort(compareStrings)),
  customSpecs: streamConfigHash({
    streams: [],
    internalDomains: [],
    roster: [],
    customSpecs: resolved.customSpecs,
    maxFileBytes: 0,
  }),
});

/** The non-secret request snapshot — sensitive inputs appear only as
 * per-field sha256 so a drift error can name the field without leaking it. */
const requestSnapshot = ({
  resolved,
  selectedOssTools,
  detectors,
  piReviewProvenance,
}: RequestSnapshotArgs): ScanRequestSnapshot => {
  const { config } = resolved;
  return {
    v: 1,
    streams: [...config.streams].sort(compareStrings),
    ...(selectedOssTools === undefined ? {} : { ossTools: selectedOssTools }),
    ...(config.piMaxFiles === undefined ? {} : { piMaxFiles: config.piMaxFiles }),
    // Legacy snapshot fields fixed (ADR 0009): a resume of an older `full`
    // scan compares these literals, as it did for the removed triage mode.
    piMode: "full",
    piTriageThreshold: 0.3,
    ...(piReviewProvenance === undefined ? {} : { piReviewProvenance }),
    maxFileBytes: config.maxFileBytes,
    inputHashes: inputHashesOf(resolved),
    detectors,
  };
};

/** Pi provenance for the fingerprint: the detector's own, or the pinned
 * "unknown" identity so a batch/plain run never resumes into the other. */
const piProvenanceOf = (built: BuiltDetectors): PiReviewProvenance | undefined => {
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

interface RequestConfigHashArgs extends StreamHashInputArgs {
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** The versioned request hash. */
const requestConfigHash = ({
  resolved,
  selectedOssTools,
  piReviewProvenance,
  env,
}: RequestConfigHashArgs): string =>
  hashJson([
    "code-scanner/request/v3",
    requestStreamHash({ resolved, selectedOssTools, piReviewProvenance }),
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
    ossTools === undefined ? undefined : OSS_TOOLS.filter((tool) => ossTools.includes(tool));
  const detectors = built.detectors.map(detectorIdVersion).sort(compareStrings);
  const piReviewProvenance = piProvenanceOf(built);
  return {
    configHash: requestConfigHash({
      resolved,
      selectedOssTools,
      piReviewProvenance,
      env,
    }),
    detectors,
    request: requestSnapshot({ resolved, selectedOssTools, detectors, piReviewProvenance }),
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
