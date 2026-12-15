// Add-stream preparation: scan validation, saved-input resolution, target
// canonicalization and worktree drift acknowledgement.

import { realpath } from "node:fs/promises";

import type { ScanRecord } from "@codescan/history";

import type { CentralRun } from "../../central/history.js";
import type { ResolvedInput } from "../../scan-command/scan-input.js";
import { checkDrift } from "../cache-warning/drift.js";
import type { AddStreamRequest } from "../cache-warning/dto.js";
import { readTrackedManifestForScan } from "../resume/resume.js";
import type { AddStreamDeps, PreparedAddStream } from "../resume/run-operations.js";
import { manifestEntriesForTarget } from "../resume/run-operations.js";
import { resolveUiInput } from "../streams/streams.js";
import {
  type AddStreamMode,
  assertStreamRequest,
  requireSavedRequest,
  requireStoredScan,
} from "./add-stream-validate.js";

export interface UiAddStreamOperationOptions extends AddStreamDeps {
  readonly openRun: (controller: AbortController, scanId: string) => CentralRun;
}

const resolveAddInput = (
  dependencies: UiAddStreamOperationOptions,
  scan: ScanRecord,
  savedRequest: NonNullable<ScanRecord["request"]>,
): Promise<ResolvedInput> =>
  resolveUiInput({
    target: scan.targetDir,
    streams: savedRequest.streams,
    request: {
      targetDir: scan.targetDir,
      streams: savedRequest.streams,
    },
    env: dependencies.env,
    dataDir: dependencies.dataDir,
    ...(dependencies.options.inputDeps === undefined
      ? {}
      : { deps: dependencies.options.inputDeps }),
  });

const driftAck = (
  request: Pick<AddStreamRequest, "acknowledgeDrift">,
): Pick<AddStreamRequest, "acknowledgeDrift"> =>
  request.acknowledgeDrift === undefined ? {} : { acknowledgeDrift: request.acknowledgeDrift };

interface ResolveAddTargetInput {
  readonly dependencies: UiAddStreamOperationOptions;
  readonly scan: ScanRecord;
  readonly savedRequest: NonNullable<ScanRecord["request"]>;
}

const resolveAddTarget = async ({
  dependencies,
  scan,
  savedRequest,
}: ResolveAddTargetInput): Promise<{
  readonly input: ResolvedInput;
  readonly targetDir: string;
}> => {
  const input = await resolveAddInput(dependencies, scan, savedRequest);
  return { input, targetDir: await realpath(input.targetDir) };
};

interface RequireAddScanInput {
  readonly dependencies: UiAddStreamOperationOptions;
  readonly scanId: string;
  readonly request: AddStreamRequest;
  readonly mode: AddStreamMode;
}

const requireAddScan = ({ dependencies, scanId, request, mode }: RequireAddScanInput) => {
  const { options } = dependencies;
  const store = options.store;
  const scan = requireStoredScan(store, scanId, mode);
  const savedRequest = requireSavedRequest(scan);
  const manifest = readTrackedManifestForScan(scanId, store, options.readTrackedManifest);
  const runs = store.scanRuns(scanId);
  assertStreamRequest({ store, scanId, scan, runs, request, mode });
  return { scan, savedRequest, manifest, runs };
};

export interface PrepareAddStreamInput {
  readonly dependencies: UiAddStreamOperationOptions;
  readonly scanId: string;
  readonly request: AddStreamRequest;
  readonly mode: AddStreamMode;
}

export const prepareAddStream = async ({
  dependencies,
  scanId,
  request,
  mode,
}: PrepareAddStreamInput): Promise<PreparedAddStream> => {
  const { scan, savedRequest, manifest, runs } = requireAddScan({
    dependencies,
    scanId,
    request,
    mode,
  });
  const { input, targetDir } = await resolveAddTarget({ dependencies, scan, savedRequest });
  const entries = manifestEntriesForTarget(targetDir, manifest);
  return splitStep0001({ entries, scan, targetDir, request, savedRequest, runs, input });
};

interface SplitStep0001Context {
  readonly entries: readonly import("@codescan/core").DiscoveredEntry[];
  readonly scan: ScanRecord;
  readonly targetDir: string;
  readonly request: AddStreamRequest;
  readonly savedRequest: import("@codescan/history").ScanRequestSnapshot;
  readonly runs: readonly import("@codescan/history").ScanRunRecord[];
  readonly input: ResolvedInput;
}
async function splitStep0001(splitContext: SplitStep0001Context): Promise<PreparedAddStream> {
  const { entries, scan, targetDir, request, savedRequest, runs, input } = splitContext;
  const storedPaths = entries.map((entry) => entry.path);
  const drift = await checkDrift(scan, {
    targetDir,
    paths: storedPaths,
    request: driftAck(request),
  });
  return {
    scan,
    savedRequest,
    runs,
    input,
    targetDir,
    entries,
    saved: new Set(storedPaths),
    drift,
  };
}
