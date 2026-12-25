// Scale-smoke budget. Limits sit at least 2x away from the worst reference run
// in docs/development/scale-smoke.md (scan 7.0 s, 717 files/s, 404 MB sampled RSS) so a
// noisy host does not fail the run; the check sets run scale-smoke alone in its own
// phase, so the measurement sees the scanner and not the load of other checks. Real
// regressions still do fail.
export interface ScaleBudget {
  readonly maxWallMs: number;
  readonly maxSampledRssMb: number;
  readonly minFilesPerSec: number;
}

export interface ScaleMeasurement {
  readonly wallMs: number;
  readonly sampledMaxRssMb: number;
  readonly filesPerSec: number;
}

export const SCALE_SMOKE_BUDGET: ScaleBudget = {
  maxWallMs: 15_000,
  maxSampledRssMb: 900,
  minFilesPerSec: 350,
};

/** Returns one message per breached limit; empty when inside the budget. */
export const checkBudget = (result: ScaleMeasurement, budget: ScaleBudget): string[] => {
  const checks: readonly (readonly [boolean, string])[] = [
    [
      result.wallMs > budget.maxWallMs,
      `wallMs: measured ${String(result.wallMs)}, limit ${String(budget.maxWallMs)}`,
    ],
    [
      result.sampledMaxRssMb > budget.maxSampledRssMb,
      `sampledMaxRssMb: measured ${String(result.sampledMaxRssMb)}, limit ${String(budget.maxSampledRssMb)}`,
    ],
    [
      result.filesPerSec < budget.minFilesPerSec,
      `filesPerSec: measured ${String(result.filesPerSec)}, minimum ${String(budget.minFilesPerSec)}`,
    ],
  ];
  return checks.flatMap(([breached, message]) => (breached ? [message] : []));
};
