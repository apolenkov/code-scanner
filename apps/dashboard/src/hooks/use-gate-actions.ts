/** Mutation state behind the gate lanes: per-row busy/error plus the
 * scan-level finish. The lanes only render what this hook returns. */

import type { Dispatch, SetStateAction } from "react";
import { useState } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";

export type GateApi = Pick<
  DashboardApi,
  "skipStream" | "retryStream" | "finishSkipped"
>;

export type GateRowMode = "idle" | "retrying" | "skipping";

export interface GateRowUi {
  readonly mode: GateRowMode;
  readonly error: string | null;
  readonly failed: "retry" | "skip" | null;
}

type SetRow = (stream: string, row: GateRowUi) => void;

interface RetryDeps {
  readonly api: GateApi;
  readonly scanId: string;
  readonly setRow: SetRow;
  readonly onJobStarted: ((jobId: number) => void) | undefined;
}

interface SkipDeps {
  readonly api: GateApi;
  readonly scanId: string;
  readonly setRow: SetRow;
}

interface FinishRunner {
  readonly api: GateApi;
  readonly scanId: string;
  readonly setFinishing: (finishing: boolean) => void;
  readonly setFinishError: (error: string | null) => void;
  readonly onJobStarted: ((jobId: number) => void) | undefined;
  readonly claim: { busy: boolean };
}

const idleRow = (): GateRowUi => ({
  mode: "idle",
  error: null,
  failed: null,
});

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Synchronous claim: state lags one render, the set wins the same tick. */
const claimBusy = (busy: Set<string>, stream: string): boolean => {
  if (busy.has(stream)) {
    return false;
  }
  busy.add(stream);
  return true;
};

const retryOne = (deps: RetryDeps, stream: string): void => {
  deps.setRow(stream, { mode: "retrying", error: null, failed: null });
  void deps.api.retryStream(deps.scanId, stream).then(
    ({ jobId }) => {
      deps.setRow(stream, idleRow());
      deps.onJobStarted?.(jobId);
    },
    (error: unknown) => {
      deps.setRow(stream, {
        mode: "idle",
        error: messageOf(error),
        failed: "retry",
      });
    },
  );
};

const skipOne = (deps: SkipDeps, stream: string): void => {
  deps.setRow(stream, { mode: "skipping", error: null, failed: null });
  void deps.api.skipStream(deps.scanId, stream).then(
    () => {
      deps.setRow(stream, idleRow());
    },
    (error: unknown) => {
      deps.setRow(stream, {
        mode: "idle",
        error: messageOf(error),
        failed: "skip",
      });
    },
  );
};

const finishOnce = (deps: FinishRunner): void => {
  if (deps.claim.busy) {
    return;
  }
  deps.claim.busy = true;
  deps.setFinishing(true);
  deps.setFinishError(null);
  void deps.api.finishSkipped(deps.scanId).then(
    ({ jobId }) => {
      deps.claim.busy = false;
      deps.setFinishing(false);
      deps.onJobStarted?.(jobId);
    },
    (error: unknown) => {
      deps.claim.busy = false;
      deps.setFinishing(false);
      deps.setFinishError(messageOf(error));
    },
  );
};

export interface GateActions {
  readonly rowOf: (stream: string) => GateRowUi;
  readonly finishing: boolean;
  readonly finishError: string | null;
  readonly runRetry: (stream: string) => void;
  readonly runSkip: (stream: string) => void;
  readonly runFinish: () => void;
}

const makeSetRow =
  (
    setRows: Dispatch<SetStateAction<Readonly<Record<string, GateRowUi>>>>,
    busy: Set<string>,
  ): SetRow =>
  (stream, row) => {
    setRows((current) => ({ ...current, [stream]: row }));
    if (row.mode === "idle") {
      busy.delete(stream);
    }
  };

export const useGateActions = (
  api: GateApi,
  scanId: string,
  onJobStarted?: (jobId: number) => void,
): GateActions => {
  const [rows, setRows] = useState<Readonly<Record<string, GateRowUi>>>({});
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [busy] = useState(() => new Set<string>());
  const [finishClaim] = useState(() => ({ busy: false }));
  const setRow = makeSetRow(setRows, busy);
  return {
    rowOf: (stream) => rows[stream] ?? idleRow(),
    finishing,
    finishError,
    runRetry: (stream) => {
      if (claimBusy(busy, stream)) {
        retryOne({ api, scanId, setRow, onJobStarted }, stream);
      }
    },
    runSkip: (stream) => {
      if (claimBusy(busy, stream)) {
        skipOne({ api, scanId, setRow }, stream);
      }
    },
    runFinish: () => {
      finishOnce({
        api,
        scanId,
        setFinishing,
        setFinishError,
        onJobStarted,
        claim: finishClaim,
      });
    },
  };
};
