import type { DemoMode } from "./demo-config.js";
import { projectFindingEvidence } from "./demo-finding-projection.js";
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

const countBy = (
  items: readonly JsonRecord[],
  key: string,
): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const item of items) {
    for (const value of new Set(reportStrings(item[key]))) {
      counts[value] = (counts[value] ?? 0) + 1;
    }
  }
  return Object.fromEntries(
    Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
};

const projectFindings = (findings: readonly JsonRecord[]) =>
  findings.map((finding) => ({
    ...(reportString(finding.id) === undefined ? {} : { id: finding.id }),
    ...(reportStrings(finding.paths).length === 0
      ? {}
      : { paths: reportStrings(finding.paths) }),
    ...(reportString(finding.kind) === undefined ? {} : { kind: finding.kind }),
    ...(reportString(finding.ruleId) === undefined
      ? {}
      : { ruleId: finding.ruleId }),
    ...(reportString(finding.severity) === undefined
      ? {}
      : { severity: finding.severity }),
    ...(reportString(finding.confidence) === undefined
      ? {}
      : { confidence: finding.confidence }),
    detectors: reportStrings(finding.detectors),
    engines: reportStrings(finding.engines),
    ...projectFindingEvidence(finding),
  }));

const projectFiles = (filesByPath: ReadonlyMap<string, JsonRecord>) =>
  [...filesByPath.values()]
    .sort((a, b) => {
      const left = reportString(a.path) ?? "";
      const right = reportString(b.path) ?? "";
      return left < right ? -1 : left > right ? 1 : 0;
    })
    .map((file) => ({
      ...(reportString(file.path) === undefined ? {} : { path: file.path }),
      ...(reportString(file.verdict) === undefined
        ? {}
        : { verdict: file.verdict }),
      findingIds: reportStrings(file.findingIds),
      ...(reportString(file.piStatus) === undefined
        ? {}
        : { piStatus: file.piStatus }),
      ...(reportString(file.piReason) === undefined
        ? {}
        : { piReason: file.piReason }),
      ...(reportString(file.piSelectionReason) === undefined
        ? {}
        : { piSelectionReason: file.piSelectionReason }),
    }));

/** A single demo process uses one Pi configuration for both scans. */
export const assertStableDemoModels = (
  before: DemoRunSummary,
  after: DemoRunSummary,
): void => {
  if (before.mode !== after.mode) {
    throw new Error("demo mode changed between scans");
  }
  if ((before.piProvenance === null) !== (after.piProvenance === null)) {
    throw new Error("demo Pi provenance changed between scans");
  }
  if (before.mode === "local") return;
  const beforePi = before.piProvenance;
  const afterPi = after.piProvenance;
  if (beforePi !== null && afterPi !== null) {
    const piChanged = PI_VERSION_FIELDS.some(
      (key) => beforePi[key] !== afterPi[key],
    );
    if (piChanged)
      throw new Error("demo Pi model provenance changed between scans");
  }
};

/** Validates coverage before publishing a comparison and omits all excerpts
 * and raw scan context from the projected results. */
export const summarizeDemoRun = (
  input: DemoRunSummaryInput,
): DemoRunSummary => {
  const validated = validateDemoReport(input);
  const detectorCounts = countBy(validated.fileFindings, "detectors");
  const engineCounts = countBy(validated.fileFindings, "engines");
  return {
    gitSha: input.gitSha,
    mode: input.mode,
    counts: validated.counts,
    coverage: validated.coverage,
    ...(validated.piCoverage === undefined
      ? {}
      : { piCoverage: validated.piCoverage }),
    piProvenance: validated.piProvenance,
    files: projectFiles(validated.filesByPath),
    findings: projectFindings(validated.fileFindings),
    sources: { detectors: detectorCounts, engines: engineCounts },
    usage: validated.usage,
    detectorVersions: validated.detectorVersions,
    ...(validated.configHash === undefined
      ? {}
      : { configHash: validated.configHash }),
    deduplication: {
      eligiblePaths: input.expectedPaths.length,
      contentGroups: input.contentGroupCount,
      duplicateGroups: input.expectedPaths.length - input.contentGroupCount,
    },
  };
};
