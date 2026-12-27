import { type GateDto, resolveRunOutcome, type RunOutcome } from "@codescan/core";
import type { HistoryFileRow, ScanRecord, ScanRunRecord } from "@codescan/history";

import type { ApiScanDetail, ApiStreamCoverage } from "../contract/dto.js";
import { coverageFromFiles } from "../read/read-coverage.js";
import { gatesForScan, type GatesForScanInput } from "./gates.js";

// A stored path without a result for a selected stream is incomplete.
// Keep its gate pending, but include it in the report's skipped count.
const includeMissing = (counts: ApiStreamCoverage | undefined, total: number) => {
  const checked = counts?.checked ?? 0;
  const errors = counts?.errors ?? 0;
  return { checked, errors, skipped: total - checked - errors };
};

const coverageForRecord = (
  files: readonly HistoryFileRow[],
  streams: readonly string[],
): Readonly<Record<string, ApiStreamCoverage>> => {
  const coverage = coverageFromFiles(files);
  return Object.assign(
    Object.create(null) as Record<string, ApiStreamCoverage>,
    Object.fromEntries(
      streams.map((stream) => [stream, includeMissing(coverage[stream], files.length)] as const),
    ),
  );
};

interface AssessmentInput extends GatesForScanInput {
  readonly record: ScanRecord;
  readonly files: readonly HistoryFileRow[];
  readonly rawRuns: readonly ScanRunRecord[];
  readonly activeJob: ApiScanDetail["activeJob"];
  readonly interrupted: boolean;
}
export const scanAssessment = (
  parts: AssessmentInput,
): { coverage: ApiScanDetail["coverage"]; gates: Record<string, GateDto>; outcome: RunOutcome } => {
  const { store, manager, record } = parts;
  const { files, rawRuns, activeJob, interrupted } = parts;
  const gates = gatesForScan({ store, manager, record, preloaded: { files, runs: rawRuns } });
  const selected = Object.keys(gates);
  const coverage = coverageForRecord(files, selected);
  const outcome = resolveRunOutcome({
    status: activeJob === null ? record.status : "running",
    interrupted,
    selected,
    skippedFiles: files.filter((row) => selected.some((id) => row.streams.get(id) === "skipped"))
      .length,
    coverage: activeJob?.perStream ?? coverage,
    totalFiles:
      activeJob?.files ??
      activeJob?.total ??
      (record.status === "running" ? record.progressTotal : files.length),
    gates,
  });
  return { coverage, gates, outcome };
};
