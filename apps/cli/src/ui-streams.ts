import type { OssTool, ScanConfig, ScanDeadline } from "@codescan/core";

import type { RequestFingerprint } from "./request-fingerprint.js";
import { scanConfigOf } from "./run-report.js";
import type { ResolvedInput, ResolveInputDeps } from "./scan-input.js";
import { resolveInput, UNKNOWN_STREAMS_MESSAGE } from "./scan-input.js";
import { UiApiError } from "./ui-api.js";
import type { StartScanRequest } from "./ui-dto.js";
import { isIsoInstant } from "./ui-dto.js";

export { checkUiPreflight } from "./ui-preflight.js";

const PREFLIGHT_FAILED = "preflight-failed";
const UNKNOWN_STREAM = "unknown-stream";
const DEADLINE_GRACE_MS = 30_000;

export const scanConfig = (
  input: ResolvedInput,
  fingerprint: RequestFingerprint,
  ossTools?: readonly OssTool[],
): ScanConfig =>
  scanConfigOf(input.targetDir, input.config, fingerprint.configHash, ossTools);

const configurationError = (messages: readonly string[]): UiApiError => {
  const unknown = messages.some((message) =>
    message.includes(UNKNOWN_STREAMS_MESSAGE),
  );
  return new UiApiError(
    unknown ? UNKNOWN_STREAM : PREFLIGHT_FAILED,
    unknown
      ? "one or more requested streams are unavailable"
      : "scan configuration could not be resolved",
    { reason: unknown ? UNKNOWN_STREAM : "configuration-unavailable" },
  );
};

/** Only the process launching the dashboard chooses this path. */
export interface UiInputDeps extends ResolveInputDeps {
  readonly configPath?: string;
}

export const resolveUiInput = async (
  target: string,
  streams: readonly string[],
  request: StartScanRequest,
  env: NodeJS.ProcessEnv,
  dataDir?: string,
  deps?: UiInputDeps,
): Promise<ResolvedInput> => {
  const messages: string[] = [];
  const result = await resolveInput(
    {
      command: "scan",
      target,
      ...(deps?.configPath === undefined
        ? {}
        : { configPath: deps.configPath }),
      flags: {
        piBatch: true,
        streams,
        ...(request.reveal === undefined ? {} : { reveal: request.reveal }),
      },
    },
    {
      out: () => undefined,
      err: (message) => messages.push(message),
      env,
      isTty: false,
    },
    {
      ...deps,
      requirePiProvider: deps?.configPath !== undefined,
      ...(dataDir === undefined ? {} : { dataDir }),
    },
  );
  if (typeof result === "number") {
    throw configurationError(messages);
  }
  return result;
};

export const deadlineFor = (
  deadlineAt: string | undefined,
  now: () => number,
): ScanDeadline | undefined => {
  if (deadlineAt === undefined) return undefined;
  if (!isIsoInstant(deadlineAt)) {
    throw new UiApiError(
      "invalid-request",
      "deadlineAt must be an ISO timestamp",
    );
  }
  const at = Date.parse(deadlineAt);
  if (!Number.isFinite(at)) {
    throw new UiApiError(
      "invalid-request",
      "deadlineAt must be an ISO timestamp",
    );
  }
  if (at <= now()) {
    throw new UiApiError("deadline-past", "the requested deadline has passed");
  }
  return { at, graceMs: DEADLINE_GRACE_MS };
};
