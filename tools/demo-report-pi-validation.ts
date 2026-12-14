// Validates Pi coverage and provenance in demo reports.
import type { DemoRunSummaryInput, JsonRecord } from "./demo-report-common.js";
import { reportNumber, reportRecord } from "./demo-report-common.js";
import type { PiTokenUsage } from "./demo-report-pi-fields-validation.js";
import {
  PI_NOT_SELECTED,
  statusCount,
  validatePiFileStatuses,
  validatePiProvenance,
  validatePiTokenUsage,
} from "./demo-report-pi-fields-validation.js";

const PI_CHECKED = "checked";

export interface PiValidationInput {
  readonly input: DemoRunSummaryInput;
  readonly findingsDocument: JsonRecord;
  readonly filesByPath: ReadonlyMap<string, JsonRecord>;
  readonly usage: JsonRecord;
  readonly expectedFileCount: number;
}

interface PiCoverageNumbers {
  readonly checked: number;
  readonly notSelected: number;
  readonly errors: number;
  readonly technicalSkipped: number;
}

const assertPiPartition = (
  coverage: JsonRecord,
  expectedFileCount: number,
  counts: PiCoverageNumbers,
): void => {
  const technicalSkipped = reportNumber(coverage.technicalSkipped);
  const selected = reportNumber(coverage.selected);
  if (
    technicalSkipped === undefined ||
    selected === undefined ||
    selected !== counts.checked + counts.errors + technicalSkipped ||
    counts.checked + counts.notSelected + counts.errors + technicalSkipped !== expectedFileCount
  ) {
    throw new Error("demo Pi coverage must partition every eligible file by its final status");
  }
};

const readCoverageNumbers = (
  input: DemoRunSummaryInput,
  coverage: JsonRecord,
  expectedFileCount: number,
): PiCoverageNumbers => {
  const checked = reportNumber(coverage.checked);
  const notSelected = reportNumber(coverage.notSelected);
  const errors = reportNumber(coverage.errors);
  const technicalSkipped = reportNumber(coverage.technicalSkipped);
  if (
    coverage.mode !== input.mode ||
    reportNumber(coverage.eligible) !== expectedFileCount ||
    checked === undefined ||
    notSelected === undefined ||
    errors === undefined ||
    technicalSkipped === undefined
  ) {
    throw new Error("demo Pi coverage must partition every eligible file by its final status");
  }
  return { checked, notSelected, errors, technicalSkipped };
};

const validatePiShape = (
  input: DemoRunSummaryInput,
  coverage: JsonRecord,
  expectedFileCount: number,
): { checked: number; notSelected: number } => {
  const counts = readCoverageNumbers(input, coverage, expectedFileCount);
  assertPiPartition(coverage, expectedFileCount, counts);
  if (counts.errors > 0 || counts.technicalSkipped > 0) {
    throw new Error("demo Pi coverage contains an error or technical skip");
  }
  if (
    input.mode === "full" &&
    (reportNumber(coverage.selected) !== expectedFileCount || counts.notSelected !== 0)
  ) {
    throw new Error("full-Pi demo must select every eligible file");
  }
  return { checked: counts.checked, notSelected: counts.notSelected };
};

const validatePiCalls = (
  input: DemoRunSummaryInput,
  coverage: JsonRecord,
  filesByPath: ReadonlyMap<string, JsonRecord>,
): void => {
  const calledGroups = new Set(
    [...filesByPath.entries()]
      .filter(([, file]) => file.piStatus === PI_CHECKED)
      .map(([path]) => {
        const sha256 = Object.hasOwn(input.pathHashes, path) ? input.pathHashes[path] : undefined;
        if (typeof sha256 !== "string" || sha256.length === 0) {
          throw new Error("demo checked Pi file is missing its content-group hash");
        }
        return sha256;
      }),
  );
  if (reportNumber(coverage.calls) !== calledGroups.size) {
    throw new Error("demo Pi calls must match the checked content groups");
  }
  if (input.requirePiCall === true && calledGroups.size === 0) {
    throw new Error("demo did not invoke Pi for any selected content group");
  }
};

/** findings.json always carries the coverage block since schema v2 — for
 * an OSS-only run every counter must be zero; presence is fine, Pi work
 * is not. */
const PI_COVERAGE_ZERO_KEYS = [
  "eligible",
  "selected",
  "checked",
  "notSelected",
  "errors",
  "technicalSkipped",
  "calls",
] as const;

const assertLocalPiCoverage = (findingsDocument: JsonRecord): void => {
  const piCoverage = reportRecord(findingsDocument.piCoverage);
  if (
    piCoverage !== undefined &&
    !PI_COVERAGE_ZERO_KEYS.every((key) => reportNumber(piCoverage[key]) === 0)
  ) {
    throw new Error("OSS-only demo unexpectedly contains Pi coverage");
  }
};

const assertLocalPiProvenance = (findingsDocument: JsonRecord): void => {
  if (findingsDocument.piProvenance !== null && findingsDocument.piProvenance !== undefined) {
    throw new Error("OSS-only demo unexpectedly contains Pi provenance");
  }
};

const validateLocalPi = (
  findingsDocument: JsonRecord,
  usage: JsonRecord,
  tokenUsage: PiTokenUsage,
): { piProvenance: null } => {
  assertLocalPiCoverage(findingsDocument);
  assertLocalPiProvenance(findingsDocument);
  if (reportNumber(usage.piCalls) !== 0) {
    throw new Error("OSS-only demo unexpectedly invoked Pi");
  }
  if (tokenUsage.input !== 0 || tokenUsage.output !== 0) {
    throw new Error("OSS-only demo unexpectedly reports Pi token usage");
  }
  return { piProvenance: null };
};

const validateFullModePi = ({
  input,
  findingsDocument,
  filesByPath,
  usage,
  expectedFileCount,
}: PiValidationInput): { piCoverage: JsonRecord; piProvenance: JsonRecord } => {
  validatePiFileStatuses(filesByPath);
  const piCoverage = reportRecord(findingsDocument.piCoverage);
  if (piCoverage === undefined) throw new Error("demo Pi coverage is missing");
  const piProvenance = validatePiProvenance(findingsDocument.piProvenance);
  const { checked, notSelected } = validatePiShape(input, piCoverage, expectedFileCount);
  validatePathCounters({ filesByPath, coverage: piCoverage, checked, notSelected });
  validatePiCalls(input, piCoverage, filesByPath);
  if (reportNumber(usage.piCalls) !== reportNumber(piCoverage.calls)) {
    throw new Error("demo Pi usage does not match the number of Pi group calls");
  }
  return { piCoverage, piProvenance };
};

interface PathCounterInput {
  readonly filesByPath: ReadonlyMap<string, JsonRecord>;
  readonly coverage: JsonRecord;
  readonly checked: number;
  readonly notSelected: number;
}

const validatePathCounters = ({
  filesByPath,
  coverage,
  checked,
  notSelected,
}: PathCounterInput): void => {
  if (
    statusCount(filesByPath, PI_CHECKED) !== checked ||
    statusCount(filesByPath, PI_NOT_SELECTED) !== notSelected ||
    statusCount(filesByPath, "error") !== reportNumber(coverage.errors) ||
    statusCount(filesByPath, "technical-skip") !== reportNumber(coverage.technicalSkipped)
  ) {
    throw new Error("demo Pi path statuses do not match Pi coverage counters");
  }
};

export const validatePi = (
  options: PiValidationInput,
): { piCoverage?: JsonRecord; piProvenance: JsonRecord | null } => {
  const tokenUsage = validatePiTokenUsage(options.usage);
  return options.input.mode === "local"
    ? validateLocalPi(options.findingsDocument, options.usage, tokenUsage)
    : validateFullModePi(options);
};
