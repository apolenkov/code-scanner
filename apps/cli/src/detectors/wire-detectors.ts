// Detector wiring (spec cli-contract + detector-custom): builds the
// enabled detector set for runScan from the resolved config and env.
// Credentials come from env only — never from the config file; custom
// detectors resolve their headersEnv through the factory (missing env is
// a preflight issue surfaced before this point).

import type { Detector, OssTool, PiReviewProvenance, PiThinkingLevel } from "@codescan/core";
import type { CustomDetectorSpec } from "@codescan/core";
import { OSS_TOOLS, piPinsOf, type PiProviderConfig, piProviderOf } from "@codescan/core";
import type { OssDetector } from "@codescan/detectors";
import {
  AGW_BASE_URL_ENV,
  createAgwDetector,
  createCustomDetector,
  createOssDetector,
  createPiDetector,
  piProfileDir,
} from "@codescan/detectors";

import { piSkillTexts, skillBoundFingerprint } from "../pi/skill-identity.js";
import type { ResolvedInput } from "../scan-command/scan-input.js";
import { createStateCell } from "../state/state-cell.js";

export interface DetectorsInput {
  readonly streams: readonly string[];
  /** Selected OSS engines; omitted means both. */
  readonly ossTools?: readonly OssTool[];
  readonly customSpecs: readonly CustomDetectorSpec[];
  readonly internalDomains: readonly string[];
  readonly roster: readonly string[];
  readonly repoRoot: string;
  /** Directory of the trusted `--config` file — cwd of custom command
   * children (spec detector-custom). */
  readonly configDir: string;
  /** Git-tracked paths — the oss repo-side stream's filter. */
  readonly trackedPaths: ReadonlySet<string>;
  readonly maxFileBytes: number;
  readonly ossWorkers: number;
  /** Per-file FIO deadline (config-file only); undefined → detector
   * default. */
  readonly fioTaskTimeoutMs: number | undefined;
  /** Operator-declared Pi deployment pins (trusted config `pi` section).
   * When both identities are pinned the Pi result is reusable across
   * runs; absent pins keep "unknown" provenance — never reused. */
  readonly piPins?: {
    readonly modelRevision: string;
    readonly routeFingerprint: string;
  };
  /** Provider, key variable and model of the pi stream (trusted config
   * `pi` section); the stream cannot be built without them — preflight
   * names the missing fields first. */
  readonly piProvider?: PiProviderConfig;
  /** Pi batch mode toggle (spec detector-pi-agent-batch "Pi batch mode") — on
   * by default; `false` is the explicit opt-out. Resolved only from
   * flag/trusted config — never from the repo-local file. */
  readonly piBatch?: boolean;
  /** `pi --thinking` level from the trusted config; absent means `low`. */
  readonly piThinking?: PiThinkingLevel;
  readonly piBatchMaxFiles?: number;
  readonly piBatchMaxInputTokens?: number;
  /** Pi window target from the trusted config; detector default when absent. */
  readonly piWindowTokens?: number;
  readonly env: NodeJS.ProcessEnv;
}

/** Pins and provider settings of the pi stream, each only when known. */
const piIdentityOf = (
  config: ResolvedInput["config"],
): Pick<DetectorsInput, "piPins" | "piProvider"> => {
  const piPins = piPinsOf(config.pi);
  const piProvider = piProviderOf(config.piProvider);
  return {
    ...(piPins === undefined ? {} : { piPins }),
    ...(piProvider === undefined ? {} : { piProvider }),
  };
};

export interface DetectorInputOptions {
  readonly streams: readonly string[];
  readonly trackedPaths: ReadonlySet<string>;
  readonly env: NodeJS.ProcessEnv;
  readonly ossTools?: readonly OssTool[] | undefined;
}

/** The one mapping from a resolved input to detector wiring, shared by the
 * CLI scan and the UI scan/add-stream paths. */
export const detectorInput = (
  input: ResolvedInput,
  options: DetectorInputOptions,
): DetectorsInput => ({
  streams: options.streams,
  ...(options.ossTools === undefined ? {} : { ossTools: options.ossTools }),
  customSpecs: input.customSpecs,
  internalDomains: input.internalDomains,
  roster: input.roster,
  repoRoot: input.targetDir,
  configDir: input.configDir,
  trackedPaths: options.trackedPaths,
  maxFileBytes: input.config.maxFileBytes,
  ossWorkers: input.config.concurrency.oss,
  fioTaskTimeoutMs: input.config.fioTaskTimeoutMs,
  ...piIdentityOf(input.config),
  piBatch: input.config.piBatch,
  ...(input.config.piThinking === undefined ? {} : { piThinking: input.config.piThinking }),
  ...(input.config.piBatchMaxFiles === undefined
    ? {}
    : { piBatchMaxFiles: input.config.piBatchMaxFiles }),
  ...(input.config.piBatchMaxInputTokens === undefined
    ? {}
    : { piBatchMaxInputTokens: input.config.piBatchMaxInputTokens }),
  ...(input.config.piWindowTokens === undefined
    ? {}
    : { piWindowTokens: input.config.piWindowTokens }),
  env: options.env,
});

export interface BuiltDetectors {
  readonly detectors: readonly Detector[];
  /** Frees the oss worker pool — await before the process exits. */
  readonly close: () => Promise<void>;
}

const buildOss = (input: DetectorsInput): OssDetector =>
  createOssDetector({
    repoRoot: input.repoRoot,
    trackedPaths: input.trackedPaths,
    domains: input.internalDomains,
    roster: input.roster,
    workerCount: input.ossWorkers,
    maxFileBytes: input.maxFileBytes,
    tools: input.ossTools ?? OSS_TOOLS,
    ...(input.fioTaskTimeoutMs === undefined ? {} : { fioTaskTimeoutMs: input.fioTaskTimeoutMs }),
  });

interface PiProvenanceInput {
  readonly provider: PiProviderConfig;
  readonly detectorVersion: string;
  readonly pins: DetectorsInput["piPins"];
  readonly batch: boolean;
}

const piProvenance = ({
  provider,
  detectorVersion,
  pins,
  batch,
}: PiProvenanceInput): PiReviewProvenance => ({
  providerId: provider.providerId,
  modelId: provider.modelId,
  modelRevision: pins?.modelRevision ?? "unknown",
  // A pinned route also names the skill text the run reads, so editing a
  // skill is a cache and resume miss; an unpinned route stays "unknown".
  routeFingerprint:
    pins === undefined
      ? "unknown"
      : skillBoundFingerprint(pins.routeFingerprint, piSkillTexts(batch)),
  detectorVersion,
  contractVersion: "pi-review-v1",
});

const piDetectorOptions = (input: DetectorsInput, provider: PiProviderConfig) => ({
  provider,
  profileDir: piProfileDir(),
  maxFileBytes: input.maxFileBytes,
  envImpl: input.env,
  ...(input.piBatch === undefined ? {} : { batch: input.piBatch }),
  ...(input.piThinking === undefined ? {} : { thinking: input.piThinking }),
  internalDomains: input.internalDomains,
  ...(input.piBatchMaxFiles === undefined ? {} : { batchMaxFiles: input.piBatchMaxFiles }),
  ...(input.piBatchMaxInputTokens === undefined
    ? {}
    : { batchMaxInputTokens: input.piBatchMaxInputTokens }),
  ...(input.piWindowTokens === undefined ? {} : { windowTokens: input.piWindowTokens }),
});

const buildPi = (input: DetectorsInput): Detector => {
  const provider = input.piProvider;
  if (provider === undefined) {
    throw new Error(
      'stream "pi" needs the "pi" section (providerId, apiKeyEnv, modelId, baseUrl) in the trusted --config',
    );
  }
  const detector = createPiDetector(piDetectorOptions(input, provider));
  return {
    ...detector,
    piReviewProvenance: piProvenance({
      provider,
      detectorVersion: detector.version,
      pins: input.piPins,
      batch: input.piBatch === true,
    }),
  };
};

const buildOne = (id: string, input: DetectorsInput): Detector | OssDetector => {
  switch (id) {
    case "agw":
      return createAgwDetector({
        baseUrl: input.env[AGW_BASE_URL_ENV] ?? "",
        apiKey: input.env.AGW_API_KEY ?? "",
        userId: input.env.AGW_USER_ID ?? "",
      });
    case "pi":
      return buildPi(input);
    case "oss":
      return buildOss(input);
    default: {
      const spec = input.customSpecs.find((s) => s.id === id);
      if (spec === undefined) {
        throw new Error(`no detector for stream "${id}"`);
      }
      return createCustomDetector(spec, {
        envImpl: input.env,
        cwd: input.configDir,
      });
    }
  }
};

const closeQuietly = (detector: Detector | OssDetector): void => {
  if ("close" in detector) void detector.close().catch(() => undefined);
};

const buildStreamDetectors = (input: DetectorsInput): readonly (Detector | OssDetector)[] => {
  const built = createStateCell<readonly (Detector | OssDetector)[]>([]);
  const buildAt = (index: number): readonly (Detector | OssDetector)[] => {
    const id = input.streams[index];
    if (id === undefined) return built.get();
    const detector = buildOne(id, input);
    built.set([...built.get(), detector]);
    return buildAt(index + 1);
  };
  try {
    return buildAt(0);
  } catch (error) {
    // A later stream failing to build must not leak the closers already
    // built (the OSS worker pool above all).
    built.get().forEach(closeQuietly);
    throw error;
  }
};

/**
 * Constructs every enabled stream's detector. Env keys were preflighted;
 * a missing one here still throws a typed error (defense in depth).
 */
export const buildDetectors = (input: DetectorsInput): BuiltDetectors => {
  const detectors = buildStreamDetectors(input);
  const closers = detectors.flatMap((detector) => ("close" in detector ? [detector.close] : []));

  return {
    detectors,
    close: async () => {
      // Isolate per-closer failures: one rejecting cleanup must not keep the
      // remaining closers (the OSS worker pool above all) from running, or
      // the process cannot exit cleanly. The first failure still surfaces.
      const results = await Promise.allSettled(closers.map((closer) => closer()));
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") {
        throw failed.reason;
      }
    },
  };
};
