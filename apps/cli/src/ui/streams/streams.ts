import type { OssTool, ScanConfig, ScanDeadline } from "@codescan/core";

import type { RequestFingerprint } from "../../preflight/request-fingerprint.js";
import { scanConfigOf } from "../../retry-attempts/run-report.js";
import type { ResolvedInput, ResolveInputDeps } from "../../scan-command/scan-input.js";
import { resolveInput, UNKNOWN_STREAMS_MESSAGE } from "../../scan-command/scan-input.js";
import { createStateCell } from "../../scan-command/state-cell.js";
import { UiApiError } from "../add-stream/api.js";
import type { StartScanRequest } from "../cache-warning/dto.js";
import { isIsoInstant } from "../cache-warning/dto.js";

export { checkUiPreflight } from "../lifecycle/preflight.js";

const PREFLIGHT_FAILED = "preflight-failed";
const UNKNOWN_STREAM = "unknown-stream";
const DEADLINE_GRACE_MS = 30_000;

export const scanConfig = (
  input: ResolvedInput,
  fingerprint: RequestFingerprint,
  ossTools?: readonly OssTool[],
): ScanConfig =>
  scanConfigOf(input.targetDir, input.config, {
    configHash: fingerprint.configHash,
    ...(ossTools === undefined ? {} : { ossTools }),
  });

const configurationError = (messages: readonly string[]): UiApiError => {
  const unknown = messages.some((message) => message.includes(UNKNOWN_STREAMS_MESSAGE));
  if (unknown) {
    return new UiApiError(UNKNOWN_STREAM, "one or more requested streams are unavailable", {
      reason: UNKNOWN_STREAM,
    });
  }
  return new UiApiError(PREFLIGHT_FAILED, "scan configuration could not be resolved", {
    reason: "configuration-unavailable",
  });
};

/** Only the process launching the dashboard chooses this path. */
export interface UiInputDeps extends ResolveInputDeps {
  readonly configPath?: string;
}

export interface ResolveUiInputArgs {
  readonly target: string;
  readonly streams: readonly string[];
  readonly request: StartScanRequest;
  readonly env: NodeJS.ProcessEnv;
  readonly dataDir?: string | undefined;
  readonly deps?: UiInputDeps | undefined;
}

const scanArgsFor = (args: ResolveUiInputArgs) => ({
  command: "scan" as const,
  target: args.target,
  ...(args.deps?.configPath === undefined ? {} : { configPath: args.deps.configPath }),
  flags: {
    piBatch: true,
    streams: args.streams,
    ...(args.request.reveal === undefined ? {} : { reveal: args.request.reveal }),
  },
});

export const resolveUiInput = async (args: ResolveUiInputArgs): Promise<ResolvedInput> => {
  const messages = createStateCell<string[]>([]);
  const result = await resolveInput(
    scanArgsFor(args),
    {
      out: () => undefined,
      err: (message) => {
        messages.set([...messages.get(), message]);
      },
      env: args.env,
      isTty: false,
    },
    {
      ...args.deps,
      ...(args.dataDir === undefined ? {} : { dataDir: args.dataDir }),
    },
  );
  if (typeof result === "number") {
    throw configurationError(messages.get());
  }
  return result;
};

export const deadlineFor = (
  deadlineAt: string | undefined,
  now: () => number,
): ScanDeadline | undefined => {
  if (deadlineAt === undefined) return undefined;
  if (!isIsoInstant(deadlineAt)) {
    throw new UiApiError("invalid-request", "deadlineAt must be an ISO timestamp");
  }
  const at = Date.parse(deadlineAt);
  if (!Number.isFinite(at)) {
    throw new UiApiError("invalid-request", "deadlineAt must be an ISO timestamp");
  }
  if (at <= now()) {
    throw new UiApiError("deadline-past", "the requested deadline has passed");
  }
  return { at, graceMs: DEADLINE_GRACE_MS };
};
