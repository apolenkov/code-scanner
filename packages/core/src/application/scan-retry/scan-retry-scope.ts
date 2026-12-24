// Shared scope shape for dispatch, retry rounds and progress emission.

import type { Detector } from "../ports/detector.port.js";
import type { ProgressTracker } from "../scan-progress/scan-progress.js";
import type { ScanConfig, ScanDeps, SemMap } from "../scan-result/scan-types.js";
import type { StateCell } from "../shared/state-cell.js";

/** The slice of dispatch state the emit/retry runner needs — every
 * DispatchScope satisfies it structurally, so no dispatch import is needed. */
export interface RetryScope {
  readonly enabled: readonly Detector[];
  readonly semaphores: SemMap;
  readonly config: ScanConfig;
  readonly runDeps: ScanDeps;
  readonly deps: ScanDeps;
  readonly tracker: ProgressTracker;
  readonly stop: { readonly check: () => unknown };
  /** Fail-fast: the first internal group error aborts the run's detector
   * signal and gates every group not yet dispatched. */
  readonly failCtl: AbortController;
  readonly failFast: StateCell<unknown>;
  /** failCtl.signal.aborted via a call — TS must not narrow a later check. */
  readonly hasFailed: () => boolean;
  /** Read after awaits so sibling task failures remain visible. */
  readonly hasSinkFailed: () => boolean;
  readonly callSink: <T>(callback: (() => T) | undefined) => T | undefined;
}
