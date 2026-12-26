import type {
  Detector,
  DetectorBatching,
  DetectorInput,
  DetectorResult,
  PiProviderConfig,
  PiThinkingLevel,
} from "@codescan/core";

import {
  DEFAULT_PI_TIMEOUT_MS,
  piBatchSkillPath,
  piProfileDir,
  piSkillPath,
  type PiSpawnFn,
} from "../pi.adapter.js";
import {
  PI_BATCH_MAX_BATCH_BYTES,
  PI_BATCH_MAX_FILES,
  PI_BATCH_MAX_INPUT_TOKENS,
  PI_BATCH_MAX_ITEM_BYTES,
  PI_BATCH_TIMEOUT_MS,
  PI_BATCH_VERSION_SUFFIX,
  PI_DETECTOR_ID,
  PI_MAX_FILE_BYTES,
  PI_WINDOW_TOKENS,
  piDetectorVersion,
} from "../pi.constants.js";
import { createPiBatchScan, type PiBatchPorts } from "../pi-batch/pi-batch.js";
import { readPiModelLimits } from "../pi-batch/pi-batch-pack.js";
import { piDomainHintLine, selectPiDomains } from "../pi-domain-hint.js";
import type { PiMessageContext } from "../pi-run/pi-message.js";
import { scanPiFile } from "../pi-run/pi-scan-file.js";

export {
  PI_BATCH_VERSION_SUFFIX,
  PI_DETECTOR_ID,
  PI_MAX_FILE_BYTES,
  PI_WINDOW_TOKENS,
  piDetectorVersion,
};
export interface PiDetectorOptions {
  readonly timeoutMs?: number;
  readonly profileDir?: string;
  readonly skillPath?: string;
  readonly maxFileBytes?: number;
  /** Provider, key variable and model — required, no defaults (spec
   * detector-pi-agent). */
  readonly provider: PiProviderConfig;
  /** `pi --thinking` level (trusted config); `low` when absent. */
  readonly thinking?: PiThinkingLevel;
  /** Configured internal domains, handed to the model as a hint line
   * (spec detector-pi-agent-prompt); normalization and the cap live in
   * pi-domain-hint.ts. */
  readonly internalDomains?: readonly string[];
  /** Opt-in batch mode (spec detector-pi-agent-batch "Pi batch mode"):
   * adds the `+batch` version suffix and the `batching` capability. */
  readonly batch?: boolean;
  readonly batchMaxFiles?: number;
  readonly batchMaxInputTokens?: number;
  /** Token estimate above which a file is scanned in windows (spec
   * detector-pi-agent-windows, windows for files over the context); trusted
   * `piWindowTokens`, `PI_WINDOW_TOKENS` when absent. */
  readonly windowTokens?: number;
  readonly spawnImpl?: PiSpawnFn;
  readonly envImpl?: NodeJS.ProcessEnv;
}

interface BatchingInput {
  readonly options: PiDetectorOptions;
  readonly context: PiMessageContext;
  readonly scanFile: PiBatchPorts["scanFile"];
  readonly version: string;
  readonly maxFileBytes: number;
}

/** The batch capability of an opted-in detector: byte-level hints for
 * the orchestrator's unit planner; the token-accurate contract lives in
 * pi-batch.ts. */
const createBatching = ({
  options,
  context,
  scanFile,
  version,
  maxFileBytes,
}: BatchingInput): DetectorBatching => ({
  maxItemBytes: PI_BATCH_MAX_ITEM_BYTES,
  maxBatchBytes: PI_BATCH_MAX_BATCH_BYTES,
  maxMembers: options.batchMaxFiles ?? PI_BATCH_MAX_FILES,
  scanBatch: createPiBatchScan({
    scanFile,
    batchContext: {
      ...context,
      skillPath: piBatchSkillPath(),
      timeoutMs: PI_BATCH_TIMEOUT_MS,
    },
    limits: {
      maxFiles: options.batchMaxFiles ?? PI_BATCH_MAX_FILES,
      maxInputTokens: options.batchMaxInputTokens ?? PI_BATCH_MAX_INPUT_TOKENS,
    },
    modelLimits: () => readPiModelLimits(context.profileDir, options.provider),
    version,
    maxFileBytes,
  }),
});

export const createPiDetector = (options: PiDetectorOptions): Detector => {
  const batch = options.batch === true;
  const version = piDetectorVersion(options.provider.modelId, batch);
  const domainHint = piDomainHintLine(selectPiDomains(options.internalDomains ?? []).domains);
  const context: PiMessageContext = {
    timeoutMs: options.timeoutMs ?? DEFAULT_PI_TIMEOUT_MS,
    profileDir: options.profileDir ?? piProfileDir(),
    skillPath: options.skillPath ?? piSkillPath(),
    provider: options.provider,
    ...(options.thinking === undefined ? {} : { thinking: options.thinking }),
    ...(domainHint === undefined ? {} : { domainHint }),
    ...(options.envImpl === undefined ? {} : { envImpl: options.envImpl }),
    ...(options.spawnImpl === undefined ? {} : { spawnImpl: options.spawnImpl }),
  };
  const fileOptions = {
    version,
    maxFileBytes: options.maxFileBytes ?? PI_MAX_FILE_BYTES,
    windowTokens: options.windowTokens ?? PI_WINDOW_TOKENS,
  };
  const scanFile = (input: DetectorInput): Promise<DetectorResult> =>
    scanPiFile(input, context, fileOptions);
  return {
    id: PI_DETECTOR_ID,
    version,
    scan: scanFile,
    ...(batch ? { batching: createBatching({ options, context, scanFile, ...fileOptions }) } : {}),
  };
};
