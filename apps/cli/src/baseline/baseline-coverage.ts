// Baseline replacement needs proof of all eligible files, not just a report.
import type { FileVerdict, ResolvedScanConfig, ScanOutcome } from "@codescan/core";

import type { Io } from "../process/io.js";
import type { assessCommand } from "../run-report/assessment.js";

/** Deliberate read-phase cuts, unlike missing files or detector skips. */
const isExclusion = (file: FileVerdict): boolean =>
  file.verdict === "skipped" && (file.reason === "binary" || file.reason === "size");

interface CoverageCounts {
  readonly eligible: number;
  readonly excluded: number;
}

const checksCoverEligible = (
  coverage: ScanOutcome["coverage"],
  streams: ResolvedScanConfig["streams"],
  { eligible, excluded }: CoverageCounts,
): boolean =>
  streams.length > 0 &&
  streams.every((stream) => {
    const counter = coverage[stream];
    return counter?.checked === eligible && counter.skipped === excluded && counter.errors === 0;
  });

const isSettled = (file: FileVerdict): boolean =>
  isExclusion(file) || file.verdict === "clean" || file.verdict === "flagged";

export interface BaselineCoverage {
  readonly excluded: number;
  readonly refusal?: string;
}

/** A skipped assessment is acceptable only with exactly the known exclusions
 * in every selected stream; a detector skip cannot substitute for a read cut. */
export const assessBaselineCoverage = (
  streams: ResolvedScanConfig["streams"],
  { files, coverage }: Pick<ScanOutcome, "files" | "coverage">,
  assessment: ReturnType<typeof assessCommand>,
): BaselineCoverage => {
  const excluded = files.filter(isExclusion).length;
  const eligible = files.length - excluded;
  if (eligible === 0) return { excluded, refusal: "no eligible files were checked" };
  if (
    (assessment.kind !== "completed" && assessment.kind !== "skipped") ||
    assessment.waiting === true
  )
    return { excluded, refusal: assessment.reason ?? assessment.label };
  if (!files.every(isSettled))
    return { excluded, refusal: "some eligible files could not be checked" };
  if (!checksCoverEligible(coverage, streams, { eligible, excluded }))
    return { excluded, refusal: "not every selected stream checked every eligible file" };
  return { excluded };
};

export const noteBaselineExclusions = (excluded: number, io: Io): void => {
  if (excluded === 0) return;
  io.err(
    `note: ${String(excluded)} ${excluded === 1 ? "file" : "files"} excluded from baseline coverage (binary or size)\n`,
  );
};
