import { type GateDto, resolveRunOutcome, type RunOutcome } from "@codescan/core";
import type { HistoryFileRow, ScanRecord, ScanRunRecord } from "@codescan/history";

import type { ApiScanDetail, ApiStreamCoverage } from "../contract/dto.js";
import { coverageFromFiles } from "../read/read-coverage.js";
import { gatesForScan, type GatesForScanInput } from "./gates.js";
import { stoppedStreams } from "./stopped-streams.js";
const coverageForRecord = (
  record: ScanRecord,
  { files, rawRuns: runs }: AssessmentInput,
  streams: readonly string[],
): Readonly<Record<string, ApiStreamCoverage>> => {
  const coverage = coverageFromFiles(files, stoppedStreams(record, runs));
  return Object.assign(
    Object.create(null) as Record<string, ApiStreamCoverage>,
    Object.fromEntries(
      streams.map(
        (stream) => [stream, coverage[stream] ?? { checked: 0, skipped: 0, errors: 0 }] as const,
      ),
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
  const coverage = coverageForRecord(record, parts, Object.keys(gates));
  const outcome = resolveRunOutcome({
    status: activeJob === null ? record.status : "running",
    interrupted,
    selected: Object.keys(gates),
    coverage: activeJob?.perStream ?? coverage,
    totalFiles:
      activeJob?.files ??
      activeJob?.total ??
      (record.status === "running" ? record.progressTotal : files.length),
    gates,
  });
  return { coverage, gates, outcome };
};
