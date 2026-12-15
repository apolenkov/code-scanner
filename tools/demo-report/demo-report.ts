// Summarises validated demo scan reports for comparison output.
import type { DemoMode } from "../core-agw/demo-config.js";
import { projectFindingEvidence } from "../core-agw/demo-finding-projection.js";
import type { DemoRunSummaryInput, JsonRecord } from "./demo-report-common.js";
import { reportString, reportStrings } from "./demo-report-common.js";
import { validateDemoReport } from "./demo-report-validation.js";

export type { DemoRunSummaryInput } from "./demo-report-common.js";

export interface DemoRunSummary extends JsonRecord {
  readonly gitSha: string;
  readonly mode: DemoMode;
  readonly counts: JsonRecord;
  readonly coverage: JsonRecord;
  readonly piCoverage?: JsonRecord;
  readonly piProvenance: JsonRecord | null;
  readonly files: readonly JsonRecord[];
  readonly findings: readonly JsonRecord[];
  readonly sources: {
    readonly detectors: Readonly<Record<string, number>>;
    readonly engines: Readonly<Record<string, number>>;
  };
  readonly usage: JsonRecord;
  readonly detectorVersions: readonly string[];
  readonly configHash?: string;
  readonly deduplication: {
    readonly eligiblePaths: number;
    readonly contentGroups: number;
    readonly duplicateGroups: number;
  };
}

const PI_VERSION_FIELDS = [
  "providerId",
  "modelId",
  "modelRevision",
  "routeFingerprint",
  "detectorVersion",
  "contractVersion",
] as const;

const compareStrings = (left: string, right: string): number => {
  if (left < right) return -1;
  return left > right ? 1 : 0;
};

const countBy = (items: readonly JsonRecord[], key: string): Record<string, number> => {
  const values = items.flatMap((item) => [...new Set(reportStrings(item[key]))]);
  const entries = Object.entries(Object.groupBy(values, (value) => value))
    .map(([value, group]) => [value, group?.length ?? 0] as const)
    .sort(([left], [right]) => compareStrings(left, right));
  return Object.fromEntries(entries);
};

const optionalString = (record: JsonRecord, key: string): JsonRecord => {
  const value = reportString(record[key]);
  return value === undefined ? {} : { [key]: value };
};

const projectFinding = (finding: JsonRecord): JsonRecord => ({
  ...optionalString(finding, "id"),
  ...(reportStrings(finding.paths).length === 0 ? {} : { paths: reportStrings(finding.paths) }),
  ...optionalString(finding, "kind"),
  ...optionalString(finding, "ruleId"),
  ...optionalString(finding, "severity"),
  ...optionalString(finding, "confidence"),
  detectors: reportStrings(finding.detectors),
  engines: reportStrings(finding.engines),
  ...projectFindingEvidence(finding),
});

const projectFindings = (findings: readonly JsonRecord[]): readonly JsonRecord[] =>
  findings.map(projectFinding);

const projectFile = (file: JsonRecord): JsonRecord => ({
  ...optionalString(file, "path"),
  ...optionalString(file, "verdict"),
  findingIds: reportStrings(file.findingIds),
  ...optionalString(file, "piStatus"),
  ...optionalString(file, "piReason"),
  ...optionalString(file, "piSelectionReason"),
});

const projectFiles = (filesByPath: ReadonlyMap<string, JsonRecord>): readonly JsonRecord[] =>
  [...filesByPath.values()]
    .sort((a, b) => compareStrings(reportString(a.path) ?? "", reportString(b.path) ?? ""))
    .map(projectFile);

const assertSameMode = (before: DemoRunSummary, after: DemoRunSummary): void => {
  if (before.mode !== after.mode) throw new Error("demo mode changed between scans");
};

const assertSameProvenancePresence = (before: DemoRunSummary, after: DemoRunSummary): void => {
  if ((before.piProvenance === null) !== (after.piProvenance === null)) {
    throw new Error("demo Pi provenance changed between scans");
  }
};

const assertSamePiVersion = (before: DemoRunSummary, after: DemoRunSummary): void => {
  const beforePi = before.piProvenance;
  const afterPi = after.piProvenance;
  if (beforePi === null || afterPi === null) return;
  if (PI_VERSION_FIELDS.some((key) => beforePi[key] !== afterPi[key])) {
    throw new Error("demo Pi model provenance changed between scans");
  }
};

/** A single demo process uses one Pi configuration for both scans. */
export const assertStableDemoModels = (before: DemoRunSummary, after: DemoRunSummary): void => {
  assertSameMode(before, after);
  assertSameProvenancePresence(before, after);
  if (before.mode !== "local") assertSamePiVersion(before, after);
};

const deduplicationCounts = (input: DemoRunSummaryInput) => ({
  eligiblePaths: input.expectedPaths.length,
  contentGroups: input.contentGroupCount,
  duplicateGroups: input.expectedPaths.length - input.contentGroupCount,
});

/** Validates coverage before publishing a comparison and omits all excerpts
 * and raw scan context from the projected results. */
export const summarizeDemoRun = (input: DemoRunSummaryInput): DemoRunSummary => {
  const validated = validateDemoReport(input);
  const detectorCounts = countBy(validated.fileFindings, "detectors");
  const engineCounts = countBy(validated.fileFindings, "engines");
  return {
    gitSha: input.gitSha,
    mode: input.mode,
    counts: validated.counts,
    coverage: validated.coverage,
    ...(validated.piCoverage === undefined ? {} : { piCoverage: validated.piCoverage }),
    piProvenance: validated.piProvenance,
    files: projectFiles(validated.filesByPath),
    findings: projectFindings(validated.fileFindings),
    sources: { detectors: detectorCounts, engines: engineCounts },
    usage: validated.usage,
    detectorVersions: validated.detectorVersions,
    ...(validated.configHash === undefined ? {} : { configHash: validated.configHash }),
    deduplication: deduplicationCounts(input),
  };
};
