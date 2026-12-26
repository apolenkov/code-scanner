// Add-stream preparation: scan validation, saved-input resolution, target
// canonicalization and worktree drift acknowledgement.

import { realpath } from "node:fs/promises";

import type { DiscoveredEntry } from "@codescan/core";
import type { ScanRecord } from "@codescan/history";

import type { CentralRun } from "../../central/history.js";
import type { ResolvedInput } from "../../scan-command/scan-input.js";
import type { AddStreamRequest } from "../contract/dto.js";
import { fsCode } from "../fs/fs-path.js";
import { UiApiError } from "../requests/api.js";
import { checkDrift } from "../resume/drift.js";
import { readTrackedManifestForScan } from "../resume/resume.js";
import type { AddStreamDeps, PreparedAddStream } from "../run-manager/run-operations.js";
import { manifestEntriesForTarget } from "../run-manager/run-operations.js";
import { resolveUiInput } from "../scan-input/streams.js";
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
  try {
    return { input, targetDir: await realpath(input.targetDir) };
  } catch (error) {
    if (fsCode(error) !== "ENOENT" && fsCode(error) !== "ENOTDIR") throw error;
    throw new UiApiError("not-a-repo", "Repository folder is missing. Restore it before retrying");
  }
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

interface DriftCheckInput {
  readonly scan: ScanRecord;
  readonly targetDir: string;
  readonly entries: readonly DiscoveredEntry[];
  readonly request: AddStreamRequest;
}

const checkPreparedDrift = ({ scan, targetDir, entries, request }: DriftCheckInput) =>
  checkDrift(scan, {
    targetDir,
    paths: entries.map((entry) => entry.path),
    request: driftAck(request),
  });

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
  const storedPaths = entries.map((entry) => entry.path);
  const drift = await checkPreparedDrift({ scan, targetDir, entries, request });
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
};
