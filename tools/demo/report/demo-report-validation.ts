// Validates demo scan artifacts and coverage before summarising them.
import type { DemoRunSummaryInput, JsonRecord, ValidatedDemoReport } from "./demo-report-common.js";
import {
  reportNumber,
  reportRecord,
  reportRecords,
  reportString,
  reportStrings,
} from "./demo-report-common.js";
import { validatePi } from "./demo-report-pi-validation.js";

const parseEnvelope = (
  input: DemoRunSummaryInput,
): { summary: JsonRecord; findingsDocument: JsonRecord } => {
  const summary = reportRecord(input.summary);
  const findingsDocument = reportRecord(input.findingsDocument);
  if (summary === undefined || findingsDocument === undefined) {
    throw new Error("demo report is malformed");
  }
  if (findingsDocument.schemaVersion !== 2) {
    throw new Error("demo requires findings.json schema version 2");
  }
  return { summary, findingsDocument };
};

const validateSummary = (
  summary: JsonRecord,
  expectedFileCount: number,
): { counts: JsonRecord; coverage: JsonRecord; usage: JsonRecord } => {
  const counts = reportRecord(summary.counts);
  if (counts === undefined || reportNumber(counts.files) !== expectedFileCount) {
    throw new Error(`demo expected ${String(expectedFileCount)} files in the scan summary`);
  }
  if (summary.exitReason !== "completed") {
    throw new Error("demo scan did not complete");
  }
  const coverage = reportRecord(summary.coverage);
  if (coverage === undefined) {
    throw new Error("demo stream coverage is missing");
  }
  return { counts, coverage, usage: reportRecord(summary.usage) ?? {} };
};

const validateStreamCoverage = (
  mode: DemoRunSummaryInput["mode"],
  coverage: JsonRecord,
  expectedFileCount: number,
): void => {
  const streams = mode === "local" ? ["oss"] : ["agw", "oss"];
  const invalid = streams.filter((stream) => {
    const row = reportRecord(coverage[stream]);
    return (
      reportNumber(row?.checked) !== expectedFileCount ||
      reportNumber(row?.skipped) !== 0 ||
      reportNumber(row?.errors) !== 0
    );
  });
  if (invalid.length > 0) {
    throw new Error(
      `demo ${invalid[0] ?? ""} coverage must check every file without skips or errors`,
    );
  }
};

const indexFiles = (
  findingsDocument: JsonRecord,
  expectedPaths: ReadonlySet<string>,
): Map<string, JsonRecord> => {
  const entries = reportRecords(findingsDocument.files).map((item) => {
    const path = reportString(item.path);
    if (path === undefined || !expectedPaths.has(path)) {
      throw new Error("demo file report contains an unknown or duplicate path");
    }
    return [path, item] as const;
  });
  const byPath = new Map(entries);
  if (byPath.size !== entries.length) {
    throw new Error("demo file report contains an unknown or duplicate path");
  }
  if (byPath.size !== expectedPaths.size) {
    throw new Error("demo file report does not cover all fixture paths");
  }
  return byPath;
};

const validateRequiredOssHits = (findings: readonly JsonRecord[], required: boolean): void => {
  const engines = new Set(findings.flatMap((finding) => reportStrings(finding.engines)));
  if (required && (!engines.has("fio") || !engines.has("gitleaks"))) {
    throw new Error("demo findings do not confirm both FIO and Gitleaks engines");
  }
};

export const validateDemoReport = (input: DemoRunSummaryInput): ValidatedDemoReport => {
  const { summary, findingsDocument } = parseEnvelope(input);
  const expectedPaths = new Set(input.expectedPaths);
  const expectedFileCount = expectedPaths.size;
  const summaryState = validateSummary(summary, expectedFileCount);
  validateStreamCoverage(input.mode, summaryState.coverage, expectedFileCount);
  const filesByPath = indexFiles(findingsDocument, expectedPaths);
  const fileFindings = reportRecords(findingsDocument.findings);
  validateRequiredOssHits(fileFindings, input.requireOssHits === true);
  const pi = validatePi({
    input,
    findingsDocument,
    filesByPath,
    usage: summaryState.usage,
    expectedFileCount,
  });
  const configHash = reportString(summary.configHash);
  return {
    ...summaryState,
    ...(pi.piCoverage === undefined ? {} : { piCoverage: pi.piCoverage }),
    piProvenance: pi.piProvenance,
    fileFindings,
    filesByPath,
    detectorVersions: reportStrings(summary.detectorVersions),
    ...(configHash === undefined ? {} : { configHash }),
  };
};
