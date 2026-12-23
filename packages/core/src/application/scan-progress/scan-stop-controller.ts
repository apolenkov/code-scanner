import type { ScanDeps, ScanStatus } from "../scan-stream-control/scan-types.js";
import { createStateCell, type StateCell } from "../scan-stream-control/state-cell.js";

export type StopReason = "manual" | "deadline";

export const statusOf = (reason: StopReason | undefined): ScanStatus => {
  switch (reason) {
    case undefined:
      return "completed";
    case "manual":
      return "stopped-manual";
    case "deadline":
      return "stopped-deadline";
  }
};

export interface StopController {
  readonly signal: AbortSignal;
  readonly check: () => StopReason | undefined;
  readonly reason: () => StopReason | undefined;
  readonly dispose: () => void;
}

type StopDeps = Pick<ScanDeps, "signal" | "deadline" | "now" | "setTimer">;

interface StopState {
  readonly reason: StopReason | undefined;
  /** Set by dispose(): a torn-down controller must not arm new timers. */
  readonly disposed: boolean;
  readonly cancels: readonly (() => void)[];
}

interface StopScope {
  readonly cell: StateCell<StopState>;
  readonly deadline: ScanDeps["deadline"];
  readonly now: ScanDeps["now"];
  readonly setTimer: ScanDeps["setTimer"];
  readonly abortInFlight: () => void;
}

const onDeadline = (scope: StopScope): void => {
  const state = scope.cell.get();
  if (state.reason !== undefined) return;
  scope.cell.set({ ...state, reason: "deadline" });
  const graceMs = scope.deadline?.graceMs ?? 0;
  if (scope.setTimer === undefined || graceMs <= 0) {
    scope.abortInFlight();
    return;
  }
  const cancel = scope.setTimer(scope.abortInFlight, graceMs);
  const current = scope.cell.get();
  scope.cell.set({ ...current, cancels: [...current.cancels, cancel] });
};

const armDeadline = (scope: StopScope): void => {
  const { deadline, now, setTimer } = scope;
  if (deadline === undefined) return;
  const msLeft = deadline.at - now();
  if (msLeft <= 0) {
    onDeadline(scope);
  } else if (setTimer !== undefined) {
    const cancel = setTimer(() => {
      onDeadline(scope);
    }, msLeft);
    const state = scope.cell.get();
    scope.cell.set({ ...state, cancels: [...state.cancels, cancel] });
  }
};

export const createStopController = (deps: StopDeps): StopController => {
  const { signal: external, deadline, now } = deps;
  const graceController = new AbortController();
  const cell = createStateCell<StopState>({ reason: undefined, disposed: false, cancels: [] });
  const scope: StopScope = {
    cell,
    deadline,
    now,
    setTimer: deps.setTimer,
    abortInFlight: () => {
      graceController.abort(new Error(`scan stopped (${cell.get().reason ?? ""})`));
    },
  };
  const onManual = (): void => {
    const state = cell.get();
    if (state.reason === undefined) {
      cell.set({ ...state, reason: "manual" });
    }
  };
  if (external?.aborted === true) {
    onManual();
  } else {
    external?.addEventListener("abort", onManual, { once: true });
  }
  armDeadline(scope);
  return stopApi({ external, graceController, onManual, scope });
};

const deadlineReached = (scope: StopScope): boolean =>
  scope.deadline !== undefined && scope.now() >= scope.deadline.at;

const checkStop = (scope: StopScope): StopReason | undefined => {
  const state = scope.cell.get();
  // After dispose() the cancel handles are gone: arming a fresh timer here
  // would leak it, so a torn-down controller reports its reason only.
  if (!state.disposed && state.reason === undefined && deadlineReached(scope)) {
    onDeadline(scope);
  }
  return scope.cell.get().reason;
};

const disposeStop = (
  scope: StopScope,
  external: AbortSignal | undefined,
  onManual: () => void,
): void => {
  const state = scope.cell.get();
  if (state.disposed) return;
  scope.cell.set({ ...state, disposed: true, cancels: [] });
  external?.removeEventListener("abort", onManual);
  state.cancels.forEach((cancel) => {
    cancel();
  });
};

interface StopApiRequest {
  readonly external: AbortSignal | undefined;
  readonly graceController: AbortController;
  readonly onManual: () => void;
  readonly scope: StopScope;
}

const stopApi = (request: StopApiRequest): StopController => {
  const { external, graceController, onManual, scope } = request;
  return {
    signal:
      external === undefined
        ? graceController.signal
        : AbortSignal.any([external, graceController.signal]),
    check: () => checkStop(scope),
    reason: () => scope.cell.get().reason,
    dispose: () => {
      disposeStop(scope, external, onManual);
    },
  };
};
