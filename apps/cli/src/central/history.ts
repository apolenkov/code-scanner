// Central + report history adapters and safe request fingerprints.

import { join } from "node:path";

import type { FileVerdict, GroupCompleted, ResolvedScanConfig, ScanProgress } from "@codescan/core";
import type {
  HistoryStore,
  ScanFinishStatus,
  ScanManifestHash,
  ScanManifestPath,
  ScanRequestSnapshot,
} from "@codescan/history";
import { DEFAULT_LOCK_STALE_MS, HistoryOwnershipError, openHistory } from "@codescan/history";

import type { CentralRun as CentralRunState, RunHistorySummary } from "./run.js";

export type { CentralRun, RunHistorySummary } from "./run.js";
export { isCentralHistoryError, openCentralRun } from "./run.js";

export interface RunHistory {
  readonly onProgress: (progress: ScanProgress) => void;
  readonly onGroupCompleted: (group: GroupCompleted) => void;
  readonly onReadPhaseVerdicts: (files: readonly FileVerdict[]) => void;
  readonly recordManifest: (entries: readonly ScanManifestPath[]) => void;
  readonly recordManifestHashes: (hashes: readonly ScanManifestHash[]) => void;
  readonly finish: (status: ScanFinishStatus, summary: RunHistorySummary | undefined) => void;
  readonly close: () => void;
}

/** Runs the write against every sink and collects the failures: one is
 * rethrown as-is, two mean both are broken and dropping the second would
 * hide it behind the first. */
const recordInBoth = (
  local: RunHistory,
  central: CentralRunState,
  write: (history: RunHistory) => void,
): readonly unknown[] =>
  [local, central].flatMap((history) => {
    try {
      write(history);
      return [];
    } catch (error) {
      return [error];
    }
  });

const throwRecordErrors = (errors: readonly unknown[]): void => {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, "both history sinks failed");
  }
};

/** The calls of a running scan go to both sinks, the central one first. */
const forwardProgress = (
  central: CentralRunState,
  local: RunHistory,
): Pick<RunHistory, "onProgress" | "onGroupCompleted" | "onReadPhaseVerdicts"> => ({
  onProgress: (progress) => {
    central.onProgress(progress);
    local.onProgress(progress);
  },
  onGroupCompleted: (group) => {
    central.onGroupCompleted(group);
    local.onGroupCompleted(group);
  },
  onReadPhaseVerdicts: (files) => {
    central.onReadPhaseVerdicts(files);
    local.onReadPhaseVerdicts(files);
  },
});

export const combineRunHistory = (central: CentralRunState, local: RunHistory): RunHistory => {
  const recordBoth = (write: (history: RunHistory) => void): void => {
    central.assertOwned();
    throwRecordErrors(recordInBoth(local, central, write));
  };

  return {
    ...forwardProgress(central, local),
    recordManifest: (entries) => {
      recordBoth((history) => {
        history.recordManifest(entries);
      });
    },
    recordManifestHashes: (hashes) => {
      recordBoth((history) => {
        history.recordManifestHashes(hashes);
      });
    },
    finish: (status, summary) => {
      recordBoth((history) => {
        history.finish(status, summary);
      });
    },
    close: () => {
      local.close();
    },
  };
};

interface OpenRunHistoryInput {
  readonly scanId: string;
  readonly owner: string;
  readonly targetDir: string;
  readonly headSha: string | undefined;
  readonly config: ResolvedScanConfig;
  readonly configHash: string;
  readonly request: ScanRequestSnapshot;
  readonly startedAt: number;
}

const openScanInput = (input: OpenRunHistoryInput, scanId: string) => ({
  id: scanId,
  targetDir: input.targetDir,
  ...(input.headSha === undefined ? {} : { headSha: input.headSha }),
  streams: input.config.streams,
  configHash: input.configHash,
  reveal: input.config.reveal,
  total: 0,
  startedAt: input.startedAt,
  request: input.request,
});

const releaseQuietly = (store: HistoryStore, owner: string): void => {
  try {
    store.releaseRun(owner);
  } catch {
    // The lease dies with the store; the original error is what matters.
  }
};

const acquireLocalLease = (store: HistoryStore, input: OpenRunHistoryInput): void => {
  if (store.acquireRun(input.scanId, input.owner, DEFAULT_LOCK_STALE_MS) === undefined) {
    throw new Error("report history lock is unavailable");
  }
};

/** Acquires the report-local lease and opens the scan row; any failure
 * releases the lease and closes the store. */
const openLocalScan = (store: HistoryStore, input: OpenRunHistoryInput): number => {
  try {
    acquireLocalLease(store, input);
  } catch (error) {
    store.close();
    throw error;
  }
  try {
    return store.openScan(openScanInput(input, input.scanId), input.owner);
  } catch (error) {
    // Cleanup must not replace the failure that brought us here.
    releaseQuietly(store, input.owner);
    store.close();
    throw error;
  }
};

const localProgress =
  (store: HistoryStore, input: OpenRunHistoryInput): RunHistory["onProgress"] =>
  (p) => {
    if (!store.updateProgress(input.scanId, p.done, p.total, input.owner)) {
      throw new HistoryOwnershipError();
    }
  };

const localFinish =
  (store: HistoryStore, input: OpenRunHistoryInput): RunHistory["finish"] =>
  (status, summary) => {
    if (
      !store.finishScan(input.scanId, status, summary, Date.now(), {
        owner: input.owner,
      })
    ) {
      throw new HistoryOwnershipError();
    }
  };

const localClose =
  (store: HistoryStore, input: OpenRunHistoryInput): RunHistory["close"] =>
  () => {
    try {
      store.releaseRun(input.owner);
    } finally {
      store.close();
    }
  };

const localRunHistory = (
  store: HistoryStore,
  input: OpenRunHistoryInput,
  runId: number,
): RunHistory => ({
  onProgress: localProgress(store, input),
  onGroupCompleted: (group) => {
    store.recordGroup(input.scanId, group, { owner: input.owner, runId });
  },
  onReadPhaseVerdicts: (files) => {
    store.recordReadVerdicts(input.scanId, files, { owner: input.owner });
  },
  recordManifest: (entries) => {
    store.recordManifest(input.scanId, entries, input.owner);
  },
  recordManifestHashes: (hashes) => {
    store.recordManifestHashes(input.scanId, hashes, input.owner);
  },
  finish: localFinish(store, input),
  close: localClose(store, input),
});

/** Opens the report-local history with the scan ID and lease from central. */
export const openRunHistory = (outDir: string, input: OpenRunHistoryInput): RunHistory => {
  const store = openHistory(join(outDir, "findings.db"));
  const runId = openLocalScan(store, input);
  return localRunHistory(store, input, runId);
};
