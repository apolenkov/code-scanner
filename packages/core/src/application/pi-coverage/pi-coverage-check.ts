// Pi summary vs per-path state reconciliation (spec scan-orchestration-pi:
// pi coverage; spec catalog-report: summary.json). Every consumer that
// re-derives the Pi counters from per-path states — the CLI report
// writer and the history export — shares this one definition of Pi's
// selection domain, so the counters piCoverageOf produces and the checks
// that guard them cannot drift apart.

import type { FileVerdict } from "../../domain/baseline/verdict.js";
import type { PiCoverageCounts } from "../scan-stream-control/scan-types.js";

/** Per-path Pi state as findings.json files and history rows carry it. */
export type PiPathState = Pick<FileVerdict, "piStatus" | "piReason" | "piSelectionReason">;

const PATH_KEYS = [
  "eligible",
  "selected",
  "checked",
  "notSelected",
  "errors",
  "technicalSkipped",
] as const;

const COUNT_KEYS = [...PATH_KEYS, "calls"] as const;

type PathCounts = Pick<PiCoverageCounts, (typeof PATH_KEYS)[number]>;

/** A read-phase exclusion never entered Pi selection. */
const isExcluded = (path: PiPathState): boolean => path.piReason === "file-excluded";

/** An exclusion is a technical skip without a selection reason; every
 * other path of a Pi run carries a full Pi stamp (status and reason).
 * This is the one per-path rule both the CLI report writer and the
 * history export apply — they share this validator, never copies of it
 * (spec catalog-report, dashboard-history-coverage). */
const wellFormed = (path: PiPathState): boolean =>
  isExcluded(path)
    ? path.piStatus === "technical-skip" && path.piSelectionReason === undefined
    : path.piStatus !== undefined && path.piReason !== undefined;

const countEligible = (paths: readonly PiPathState[]): PathCounts => {
  const eligible = paths.filter((path) => !isExcluded(path));
  const count = (predicate: (path: PiPathState) => boolean): number =>
    eligible.filter(predicate).length;
  return {
    eligible: eligible.length,
    selected: count((path) => path.piSelectionReason !== undefined),
    checked: count((path) => path.piStatus === "checked"),
    // A selected path is never not-selected: a stored not-selected path has
    // no selection reason, so a path carrying one cannot sit in this bucket
    // (spec scan-orchestration-pi: pi coverage).
    notSelected: count(
      (path) => path.piStatus === "not-selected" && path.piSelectionReason === undefined,
    ),
    errors: count((path) => path.piStatus === "error"),
    technicalSkipped: count((path) => path.piStatus === "technical-skip"),
  };
};

/** True when the Pi counters reconcile with the per-path states and the
 * recorded Pi calls: every counter counts eligible paths only,
 * eligible = selected + notSelected, selected = checked + errors +
 * technicalSkipped, and calls = piCalls <= selected. */
export const piCoverageMatchesPaths = (
  coverage: PiCoverageCounts,
  paths: readonly PiPathState[],
  piCalls: number,
): boolean => {
  const counts = COUNT_KEYS.every(
    (key) => Number.isSafeInteger(coverage[key]) && coverage[key] >= 0,
  );
  if (!counts || !paths.every(wellFormed)) return false;
  const byPath = countEligible(paths);
  return (
    PATH_KEYS.every((key) => coverage[key] === byPath[key]) &&
    coverage.eligible === coverage.selected + coverage.notSelected &&
    coverage.selected === coverage.checked + coverage.errors + coverage.technicalSkipped &&
    coverage.calls === piCalls &&
    coverage.calls <= coverage.selected
  );
};
