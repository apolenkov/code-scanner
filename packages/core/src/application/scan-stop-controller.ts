import type { ScanDeps, ScanStatus } from "./scan-types.js";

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

interface StopScope {
  readonly state: { reason: StopReason | undefined };
  /** Set by dispose(): a torn-down controller must not arm new timers. */
  disposed: boolean;
  readonly deadline: ScanDeps["deadline"];
  readonly now: ScanDeps["now"];
  readonly setTimer: ScanDeps["setTimer"];
  readonly abortInFlight: () => void;
  readonly cancels: (() => void)[];
}

const onDeadline = (scope: StopScope): void => {
  if (scope.state.reason !== undefined) return;
  scope.state.reason = "deadline";
  const graceMs = scope.deadline?.graceMs ?? 0;
  if (scope.setTimer === undefined || graceMs <= 0) {
    scope.abortInFlight();
    return;
  }
  scope.cancels.push(scope.setTimer(scope.abortInFlight, graceMs));
};

const armDeadline = (scope: StopScope): void => {
  const { deadline, now, setTimer, cancels } = scope;
  if (deadline === undefined) return;
  const msLeft = deadline.at - now();
  if (msLeft <= 0) {
    onDeadline(scope);
  } else if (setTimer !== undefined) {
    cancels.push(setTimer(() => onDeadline(scope), msLeft));
  }
};

export const createStopController = (deps: StopDeps): StopController => {
  const { signal: external, deadline, now } = deps;
  const graceController = new AbortController();
  const scope: StopScope = {
    state: { reason: undefined },
    disposed: false,
    deadline,
    now,
    setTimer: deps.setTimer,
    abortInFlight: () => {
      graceController.abort(
        new Error(`scan stopped (${scope.state.reason ?? ""})`),
      );
    },
    cancels: [],
  };
  const onManual = (): void => {
    scope.state.reason ??= "manual";
  };

  if (external?.aborted === true) {
    onManual();
  } else {
    external?.addEventListener("abort", onManual, { once: true });
  }
  armDeadline(scope);
  return stopApi(external, graceController, onManual, scope);
};

const stopApi = (
  external: AbortSignal | undefined,
  graceController: AbortController,
  onManual: () => void,
  scope: StopScope,
): StopController => ({
  signal:
    external === undefined
      ? graceController.signal
      : AbortSignal.any([external, graceController.signal]),
  check: () => {
    // After dispose() the cancel handles are gone: arming a fresh timer here
    // would leak it, so a torn-down controller reports its reason only.
    if (
      !scope.disposed &&
      scope.state.reason === undefined &&
      scope.deadline !== undefined &&
      scope.now() >= scope.deadline.at
    ) {
      onDeadline(scope);
    }
    return scope.state.reason;
  },
  reason: () => scope.state.reason,
  dispose: () => {
    if (scope.disposed) return;
    scope.disposed = true;
    external?.removeEventListener("abort", onManual);
    for (const cancel of scope.cancels.splice(0)) cancel();
  },
});
