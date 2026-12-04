// Stream input preparation for stream jobs: the base fingerprint
// check against the saved scan plus the single-stream preflight input.
// Shared by add-stream and tail retry.

import type { OssTool, ScanDeps, StoredDetectorResult } from "@codescan/core";
import { streamKeyOf } from "@codescan/core";

import type { RequestFingerprint } from "./request-fingerprint.js";
import { buildRequestFingerprint } from "./request-fingerprint.js";
import { warnGateNotices, warnUiEgress } from "./run-report.js";
import type { ResolvedInput } from "./scan-input.js";
import type { AddStreamRequest } from "./ui-dto.js";
import {
  assertResumeFingerprint,
  ossToolsOf,
  streamDetectorFingerprint,
} from "./ui-resume.js";
import type {
  AddStreamDeps,
  PendingBuilds,
  PreparedAddStream,
} from "./ui-run-operations.js";
import { closeBuiltDetectors } from "./ui-run-operations.js";
import type { CompletedFor } from "./ui-stream-retry.js";
import { checkUiPreflight, resolveUiInput } from "./ui-streams.js";
import type { BuiltDetectors } from "./wire-detectors.js";
import { detectorInput } from "./wire-detectors.js";

export const verifyBaseScan = async (
  deps: AddStreamDeps,
  prepared: PreparedAddStream,
  built: PendingBuilds,
): Promise<void> => {
  const { env, build } = deps;
  const ossTools = ossToolsOf(prepared.savedRequest.ossTools);
  const baseInput = { ...prepared.input, targetDir: prepared.targetDir };
  const baseBuilt = build(
    detectorInput(
      baseInput,
      prepared.savedRequest.streams,
      prepared.saved,
      env,
      ossTools,
    ),
  );
  built.base = baseBuilt;
  const baseFingerprint = buildRequestFingerprint(baseInput, baseBuilt, {
    env,
    ...(ossTools === undefined ? {} : { ossTools }),
  });
  assertResumeFingerprint(prepared.scan, baseFingerprint);
  await closeBuiltDetectors(built.base);
  built.base = undefined;
};

export const streamInputFor = async (
  deps: AddStreamDeps,
  prepared: PreparedAddStream,
  request: AddStreamRequest,
): Promise<ResolvedInput> => {
  const { options, preflight, env, dataDir } = deps;
  const preflightInput = await resolveUiInput(
    prepared.targetDir,
    [request.detectorId],
    {
      targetDir: prepared.targetDir,
      streams: [request.detectorId],
      reveal: prepared.input.config.reveal,
    },
    env,
    dataDir,
    options.inputDeps,
  );
  await checkUiPreflight(preflightInput, preflight, {
    targetDir: prepared.targetDir,
    streams: [request.detectorId],
    ...(request.ossTools === undefined ? {} : { ossTools: request.ossTools }),
    ...(options.warn === undefined ? {} : { warn: options.warn }),
  });
  warnUiEgress(preflightInput.config, options.warn);
  warnGateNotices(preflightInput.gateNotices, options.warn);
  return preflightInput;
};

export interface StreamRunSpec {
  readonly addedBuilt: BuiltDetectors;
  readonly fingerprint: RequestFingerprint;
  readonly streamKey: string;
  readonly detectorFp: string;
  readonly inputFp: string;
  readonly completed: ReadonlyMap<string, StoredDetectorResult>;
  /** The gate state resolved for this stream run — reported verbatim. */
  readonly piGateStatus: ScanDeps["piGateStatus"];
}

const buildAddedDetectors = (
  deps: AddStreamDeps,
  prepared: PreparedAddStream,
  request: AddStreamRequest,
  streamInput: ResolvedInput,
  built: PendingBuilds,
  tools: readonly OssTool[] | undefined,
): Pick<StreamRunSpec, "addedBuilt" | "fingerprint" | "streamKey"> => {
  const { env, build } = deps;
  const addedBuilt = build(
    detectorInput(
      streamInput,
      [request.detectorId],
      prepared.saved,
      env,
      tools,
    ),
  );
  // Hand the built detectors over before anything else can throw: the
  // caller's cleanup only closes what it can see in `built`.
  built.added = addedBuilt;
  const fingerprint = buildRequestFingerprint(streamInput, addedBuilt, {
    env,
    ...(tools === undefined ? {} : { ossTools: tools }),
  });
  const streamKey = streamKeyOf(request.detectorId, tools);
  return { addedBuilt, fingerprint, streamKey };
};

export const buildStreamRun = (
  deps: AddStreamDeps,
  prepared: PreparedAddStream,
  request: AddStreamRequest,
  streamInput: ResolvedInput,
  built: PendingBuilds,
  tools: readonly OssTool[] | undefined,
  completedFor: CompletedFor,
): StreamRunSpec => {
  const { addedBuilt, fingerprint, streamKey } = buildAddedDetectors(
    deps,
    prepared,
    request,
    streamInput,
    built,
    tools,
  );
  const detectorFp = streamDetectorFingerprint(fingerprint, request.detectorId);
  const inputFp = fingerprint.configHash;
  return {
    addedBuilt,
    fingerprint,
    streamKey,
    detectorFp,
    inputFp,
    completed: completedFor(streamKey, detectorFp, inputFp),
    piGateStatus: streamInput.piGateStatus,
  };
};
