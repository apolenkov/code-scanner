import type { ScanDeps } from "../scan-stream-control/scan-types.js";

export const monotonicNow = (deps: Pick<ScanDeps, "monotonicNow">): number => deps.monotonicNow();

export const elapsedMs = (started: number, ended: number): number => {
  const elapsed = ended - started;
  return Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
};
