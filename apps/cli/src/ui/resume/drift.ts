// Worktree drift probe: compares today's git state against the scan-time
// snapshot. Drift always uses the scan-time manifest, never today's
// tracked-file set.

import { realpath } from "node:fs/promises";

import { gitHeadSha, worktreeStatus } from "@codescan/core";
import type { HistoryStore, ScanRecord } from "@codescan/history";

import type { AddStreamRequest, DriftInfo, DriftProbe } from "../contract/dto.js";
import { UiApiError } from "../requests/api.js";
import type { TrackedManifestEntry, UiRunManagerOptions } from "../run-manager/run-operations.js";

const driftInfoOf = (
  scan: ScanRecord,
  headNow: string | undefined,
  status: Awaited<ReturnType<typeof worktreeStatus>>,
): DriftInfo => ({
  headThen: scan.headSha ?? null,
  headNow: headNow ?? null,
  filesAdded: status.filesAdded.length,
  filesRemoved: status.filesRemoved.length,
  filesModified: status.filesModified.length,
});

const probeDrift = async (
  scan: ScanRecord,
  manifest: readonly TrackedManifestEntry[],
): Promise<DriftInfo> => {
  try {
    const targetDir = await realpath(scan.targetDir);
    const paths = manifest.map((entry) => entry.path);
    const [headNow, status] = await Promise.all([
      gitHeadSha(targetDir),
      worktreeStatus(targetDir, paths),
    ]);
    return driftInfoOf(scan, headNow, status);
  } catch (error) {
    if (
      error instanceof Error &&
      error.name === "GitDiscoveryError" &&
      "code" in error &&
      error.code === "not-a-git-repository"
    ) {
      throw new UiApiError("not-a-repo", "scan target is no longer a git repository");
    }
    throw new UiApiError("drift-unavailable", "worktree drift could not be checked");
  }
};

/** Drift uses the scan-time manifest, never today's tracked-file set. */
export const createUiDriftProbe =
  (
    store: HistoryStore,
    readManifest: UiRunManagerOptions["readTrackedManifest"] = (scanId) => store.manifest(scanId),
  ): DriftProbe =>
  async (scan) => {
    const manifest = readManifest(scan.id);
    if (manifest === undefined) {
      throw new UiApiError("invalid-request", "the original tracked-file set is unavailable", {
        reason: "original-file-set-unavailable",
      });
    }
    return probeDrift(scan, manifest);
  };

export interface CheckDriftInput {
  readonly targetDir: string;
  readonly paths: readonly string[];
  readonly request: Pick<AddStreamRequest, "acknowledgeDrift">;
}

export const checkDrift = async (
  scan: ScanRecord,
  { targetDir, paths, request }: CheckDriftInput,
): Promise<Awaited<ReturnType<typeof worktreeStatus>>> => {
  const headNow = await gitHeadSha(targetDir);
  const status = await worktreeStatus(targetDir, paths);
  const drift = driftInfoOf(scan, headNow, status);
  const changed =
    scan.headSha === undefined ||
    headNow === undefined ||
    scan.headSha !== headNow ||
    status.filesAdded.length > 0 ||
    status.filesRemoved.length > 0 ||
    status.filesModified.length > 0;
  if (changed && request.acknowledgeDrift !== true) {
    throw new UiApiError(
      "head-drift",
      "repository changed since the scan; confirm to scan saved paths",
      drift,
    );
  }
  return status;
};
