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

const assertPiPartition = (
  coverage: JsonRecord,
  expectedFileCount: number,
  counts: { checked: number; notSelected: number; errors: number },
): void => {
  const technicalSkipped = reportNumber(coverage.technicalSkipped);
  const selected = reportNumber(coverage.selected);
  if (
    technicalSkipped === undefined ||
    selected === undefined ||
    selected !== counts.checked + counts.errors + technicalSkipped ||
    counts.checked + counts.notSelected + counts.errors + technicalSkipped !==
      expectedFileCount
  ) {
    throw new Error(
      "demo Pi coverage must partition every eligible file by its final status",
    );
  }
};

const validatePiShape = (
  input: DemoRunSummaryInput,
  coverage: JsonRecord,
  expectedFileCount: number,
): { checked: number; notSelected: number } => {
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
    throw new Error(
      "demo Pi coverage must partition every eligible file by its final status",
    );
  }
  assertPiPartition(coverage, expectedFileCount, {
    checked,
    notSelected,
    errors,
  });
  if (errors > 0 || technicalSkipped > 0) {
    throw new Error("demo Pi coverage contains an error or technical skip");
  }
  if (
    input.mode === "full" &&
    (reportNumber(coverage.selected) !== expectedFileCount || notSelected !== 0)
  ) {
    throw new Error("full-Pi demo must select every eligible file");
  }
  return { checked, notSelected };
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
        const sha256 = Object.hasOwn(input.pathHashes, path)
          ? input.pathHashes[path]
          : undefined;
        if (typeof sha256 !== "string" || sha256.length === 0) {
          throw new Error(
            "demo checked Pi file is missing its content-group hash",
          );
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

const validateLocalPi = (
  findingsDocument: JsonRecord,
  usage: JsonRecord,
  tokenUsage: PiTokenUsage,
): { piProvenance: null } => {
  const piCoverage = reportRecord(findingsDocument.piCoverage);
  if (
    piCoverage !== undefined &&
    !PI_COVERAGE_ZERO_KEYS.every((key) => reportNumber(piCoverage[key]) === 0)
  ) {
    throw new Error("OSS-only demo unexpectedly contains Pi coverage");
  }
  if (
    findingsDocument.piProvenance !== null &&
    findingsDocument.piProvenance !== undefined
  ) {
    throw new Error("OSS-only demo unexpectedly contains Pi provenance");
  }
  if (reportNumber(usage.piCalls) !== 0) {
    throw new Error("OSS-only demo unexpectedly invoked Pi");
  }
  if (tokenUsage.input !== 0 || tokenUsage.output !== 0) {
    throw new Error("OSS-only demo unexpectedly reports Pi token usage");
  }
  return { piProvenance: null };
};

const validateCorporatePi = (
  input: DemoRunSummaryInput,
  findingsDocument: JsonRecord,
  filesByPath: ReadonlyMap<string, JsonRecord>,
  usage: JsonRecord,
  expectedFileCount: number,
): { piCoverage: JsonRecord; piProvenance: JsonRecord } => {
  validatePiFileStatuses(filesByPath);
  const piCoverage = reportRecord(findingsDocument.piCoverage);
  if (piCoverage === undefined) throw new Error("demo Pi coverage is missing");
  const piProvenance = validatePiProvenance(findingsDocument.piProvenance);
  const { checked, notSelected } = validatePiShape(
    input,
    piCoverage,
    expectedFileCount,
  );
  validatePathCounters(filesByPath, piCoverage, checked, notSelected);
  validatePiCalls(input, piCoverage, filesByPath);
  if (reportNumber(usage.piCalls) !== reportNumber(piCoverage.calls)) {
    throw new Error(
      "demo Pi usage does not match the number of Pi group calls",
    );
  }
  return { piCoverage, piProvenance };
};

const validatePathCounters = (
  filesByPath: ReadonlyMap<string, JsonRecord>,
  coverage: JsonRecord,
  checked: number,
  notSelected: number,
): void => {
  if (
    statusCount(filesByPath, PI_CHECKED) !== checked ||
    statusCount(filesByPath, PI_NOT_SELECTED) !== notSelected ||
    statusCount(filesByPath, "error") !== reportNumber(coverage.errors) ||
    statusCount(filesByPath, "technical-skip") !==
      reportNumber(coverage.technicalSkipped)
  ) {
    throw new Error("demo Pi path statuses do not match Pi coverage counters");
  }
};

export const validatePi = (
  input: DemoRunSummaryInput,
  findingsDocument: JsonRecord,
  filesByPath: ReadonlyMap<string, JsonRecord>,
  usage: JsonRecord,
  expectedFileCount: number,
): { piCoverage?: JsonRecord; piProvenance: JsonRecord | null } => {
  const tokenUsage = validatePiTokenUsage(usage);
  return input.mode === "local"
    ? validateLocalPi(findingsDocument, usage, tokenUsage)
    : validateCorporatePi(
        input,
        findingsDocument,
        filesByPath,
        usage,
        expectedFileCount,
      );
};
