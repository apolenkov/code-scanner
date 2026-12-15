// Stream input preparation for stream jobs: the base fingerprint
// check against the saved scan plus the single-stream preflight input.
// Shared by add-stream and tail retry.

import type { OssTool, StoredDetectorResult } from "@codescan/core";
import { streamKeyOf } from "@codescan/core";

import type { RequestFingerprint } from "../../preflight/request-fingerprint.js";
import { buildRequestFingerprint } from "../../preflight/request-fingerprint.js";
import { warnInputNotices, warnUiEgress } from "../../retry-attempts/run-report.js";
import type { ResolvedInput } from "../../scan-command/scan-input.js";
import { createStateCell, type StateCell } from "../../scan-command/state-cell.js";
import type { BuiltDetectors } from "../../stream-activity/wire-detectors.js";
import { detectorInput } from "../../stream-activity/wire-detectors.js";
import type { AddStreamRequest } from "../cache-warning/dto.js";
import {
  assertResumeFingerprint,
  ossToolsOf,
  streamDetectorFingerprint,
} from "../resume/resume.js";
import type { AddStreamDeps, PreparedAddStream } from "../resume/run-operations.js";
import { closeBuiltDetectors } from "../resume/run-operations.js";
import { checkUiPreflight, resolveUiInput } from "../streams/streams.js";
import type { CompletedFor } from "./stream-retry.js";

export interface PendingBuildsValue {
  readonly base: BuiltDetectors | undefined;
  readonly added: BuiltDetectors | undefined;
}

export type PendingBuilds = StateCell<PendingBuildsValue>;

export const createPendingBuilds = (): PendingBuilds =>
  createStateCell<PendingBuildsValue>({ base: undefined, added: undefined });

export const verifyBaseScan = async (
  deps: AddStreamDeps,
  prepared: PreparedAddStream,
  built: PendingBuilds,
): Promise<void> => {
  const { env, build } = deps;
  const ossTools = ossToolsOf(prepared.savedRequest.ossTools);
  const baseInput = { ...prepared.input, targetDir: prepared.targetDir };
  const baseBuilt = build(
    detectorInput(baseInput, {
      streams: prepared.savedRequest.streams,
      trackedPaths: prepared.saved,
      env,
      ...(ossTools === undefined ? {} : { ossTools }),
    }),
  );
  built.set({ ...built.get(), base: baseBuilt });
  const baseFingerprint = buildRequestFingerprint(baseInput, baseBuilt, {
    env,
    ...(ossTools === undefined ? {} : { ossTools }),
  });
  assertResumeFingerprint(prepared.scan, baseFingerprint);
  await closeBuiltDetectors(built.get().base);
  built.set({ ...built.get(), base: undefined });
};

export const streamInputFor = async (
  deps: AddStreamDeps,
  prepared: PreparedAddStream,
  request: AddStreamRequest,
): Promise<ResolvedInput> => {
  const { options, preflight, env, dataDir } = deps;
  const preflightInput = await resolveUiInput({
    target: prepared.targetDir,
    streams: [request.detectorId],
    request: {
      targetDir: prepared.targetDir,
      streams: [request.detectorId],
      reveal: prepared.input.config.reveal,
    },
    env,
    dataDir,
    ...(options.inputDeps === undefined ? {} : { deps: options.inputDeps }),
  });
  await checkUiPreflight(preflightInput, preflight, {
    targetDir: prepared.targetDir,
    streams: [request.detectorId],
    ...(request.ossTools === undefined ? {} : { ossTools: request.ossTools }),
    ...(options.warn === undefined ? {} : { warn: options.warn }),
  });
  warnUiEgress(preflightInput.config, options.warn);
  warnInputNotices(preflightInput.inputNotices, options.warn);
  return preflightInput;
};

export interface StreamRunSpec {
  readonly addedBuilt: BuiltDetectors;
  readonly fingerprint: RequestFingerprint;
  readonly streamKey: string;
  readonly detectorFp: string;
  readonly inputFp: string;
  readonly completed: ReadonlyMap<string, StoredDetectorResult>;
}

interface BuildAddedDetectorsInput {
  readonly deps: AddStreamDeps;
  readonly prepared: PreparedAddStream;
  readonly request: AddStreamRequest;
  readonly streamInput: ResolvedInput;
  readonly built: PendingBuilds;
  readonly tools: readonly OssTool[] | undefined;
}

const buildAddedDetectors = ({
  deps,
  prepared,
  request,
  streamInput,
  built,
  tools,
}: BuildAddedDetectorsInput): Pick<StreamRunSpec, "addedBuilt" | "fingerprint" | "streamKey"> => {
  const { env, build } = deps;
  const addedBuilt = build(
    detectorInput(streamInput, {
      streams: [request.detectorId],
      trackedPaths: prepared.saved,
      env,
      ...(tools === undefined ? {} : { ossTools: tools }),
    }),
  );
  // Hand the built detectors over before anything else can throw: the
  // caller's cleanup only closes what it can see in `built`.
  built.set({ ...built.get(), added: addedBuilt });
  const fingerprint = buildRequestFingerprint(streamInput, addedBuilt, {
    env,
    ...(tools === undefined ? {} : { ossTools: tools }),
  });
  const streamKey = streamKeyOf(request.detectorId, tools);
  return { addedBuilt, fingerprint, streamKey };
};

interface BuildStreamRunInput extends BuildAddedDetectorsInput {
  readonly completedFor: CompletedFor;
}

export const buildStreamRun = ({
  deps,
  prepared,
  request,
  streamInput,
  built,
  tools,
  completedFor,
}: BuildStreamRunInput): StreamRunSpec => {
  const { addedBuilt, fingerprint, streamKey } = buildAddedDetectors({
    deps,
    prepared,
    request,
    streamInput,
    built,
    tools,
  });
  const detectorFp = streamDetectorFingerprint(fingerprint, request.detectorId);
  const inputFp = fingerprint.configHash;
  return {
    addedBuilt,
    fingerprint,
    streamKey,
    detectorFp,
    inputFp,
    completed: completedFor(streamKey, detectorFp, inputFp),
  };
};
