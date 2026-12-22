/** Mutation state behind the gate lanes: per-row busy/error plus the
 * scan-level finish. The lanes only render what this hook returns. */

import type { Dispatch, SetStateAction } from "react";
import { useState } from "react";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";

export type GateApi = Pick<DashboardApi, "skipStream" | "retryStream" | "finishSkipped">;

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
  readonly finishing: boolean;
}

const idleRow = (): GateRowUi => ({
  mode: "idle",
  error: null,
  failed: null,
});

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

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
  if (deps.finishing) {
    return;
  }
  deps.setFinishing(true);
  deps.setFinishError(null);
  void deps.api.finishSkipped(deps.scanId).then(
    ({ jobId }) => {
      deps.setFinishing(false);
      deps.onJobStarted?.(jobId);
    },
    (error: unknown) => {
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
  (setRows: Dispatch<SetStateAction<Readonly<Record<string, GateRowUi>>>>): SetRow =>
  (stream, row) => {
    setRows((current) => ({ ...current, [stream]: row }));
  };

interface RetryGuard extends RetryDeps {
  readonly rows: Readonly<Record<string, GateRowUi>>;
}

const retryIfIdle = (deps: RetryGuard, stream: string): void => {
  if ((deps.rows[stream]?.mode ?? "idle") === "idle") {
    retryOne(deps, stream);
  }
};

interface SkipGuard extends SkipDeps {
  readonly rows: Readonly<Record<string, GateRowUi>>;
}

const skipIfIdle = (deps: SkipGuard, stream: string): void => {
  if ((deps.rows[stream]?.mode ?? "idle") === "idle") {
    skipOne(deps, stream);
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
  const setRow = makeSetRow(setRows);
  return {
    rowOf: (stream) => rows[stream] ?? idleRow(),
    finishing,
    finishError,
    runRetry: (stream) => {
      retryIfIdle({ api, scanId, setRow, onJobStarted, rows }, stream);
    },
    runSkip: (stream) => {
      skipIfIdle({ api, scanId, setRow, rows }, stream);
    },
    runFinish: () => {
      finishOnce({ api, scanId, setFinishing, setFinishError, onJobStarted, finishing });
    },
  };
};
