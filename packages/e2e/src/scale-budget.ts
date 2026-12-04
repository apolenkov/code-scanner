// Scale-smoke budget. Limits sit at least 2x away from the worst reference run
// in docs/scale-smoke.md (scan 7.0 s, 717 files/s, 404 MB sampled RSS) so a
// noisy CI runner does not fail the scheduled job; real regressions still do.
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
export const checkBudget = (
  result: ScaleMeasurement,
  budget: ScaleBudget,
): string[] => {
  const violations: string[] = [];
  if (result.wallMs > budget.maxWallMs) {
    violations.push(
      `wallMs: measured ${result.wallMs}, limit ${budget.maxWallMs}`,
    );
  }
  if (result.sampledMaxRssMb > budget.maxSampledRssMb) {
    violations.push(
      `sampledMaxRssMb: measured ${result.sampledMaxRssMb}, limit ${budget.maxSampledRssMb}`,
    );
  }
  if (result.filesPerSec < budget.minFilesPerSec) {
    violations.push(
      `filesPerSec: measured ${result.filesPerSec}, minimum ${budget.minFilesPerSec}`,
    );
  }
  return violations;
};
