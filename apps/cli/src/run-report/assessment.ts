import { resolveRunOutcome, type RunOutcome, type ScanOutcome } from "@codescan/core";

export const assessCommand = (
  selected: readonly string[],
  scan: Pick<ScanOutcome, "files" | "coverage" | "status">,
): RunOutcome => {
  const coverage = Object.fromEntries(
    selected.map((stream) => [
      stream,
      scan.coverage[stream] ?? { checked: 0, errors: 0, skipped: 0 },
    ]),
  );
  return resolveRunOutcome({
    status: scan.status,
    totalFiles: scan.files.length,
    selected,
    coverage,
  });
};

export const commandStatus = (assessment: RunOutcome): string =>
  assessment.kind === "completed" ? assessment.kind : assessment.headline;

export const requiresFailure = (
  assessment: ReturnType<typeof assessCommand>,
  allow: boolean,
  fileError: boolean,
): boolean => {
  if (assessment.waiting === true) return true;
  switch (assessment.kind) {
    case "completed":
      return fileError && !allow;
    case "skipped":
      return false;
    case "nothing-checked":
    case "completed-with-errors":
      return !allow;
    case "failed":
    case "running":
    case "waiting":
    case "unverified":
    case "stopped":
      return true;
  }
};
