// Rebuilds report data from a portable history snapshot; staging and publish live in ui-export.ts.

import type {
  DetectorId,
  FileVerdict,
  Finding,
  ScanOutcome,
  ScanTimings,
  StreamCoverage,
} from "@codescan/core";
import { isRecord } from "@codescan/core";
import type { ConsolidatedFileRow, ScanRecord } from "@codescan/history";
import { decodeScanSummary, openHistory } from "@codescan/history";
import { buildSummary } from "@codescan/report";

import {
  applyJudgmentOverlay,
  historicJevFingerprint,
} from "./judge-overlay.js";
import { ReportExportError } from "./ui-export-db.js";
import { reportPiData } from "./ui-export-pi.js";
import { verdictsOf } from "./ui-export-verdicts.js";
import { coverageFromFiles } from "./ui-read.js";

const validatedUsage = (
  persisted: unknown,
): NonNullable<ScanOutcome["usage"]> => {
  const usage = decodeScanSummary(persisted).usage;
  if (usage === undefined) {
    throw new ReportExportError(
      "export-metadata-invalid",
      "export: validated PI usage metadata is unavailable for this scan",
    );
  }
  return usage;
};

const persistedOf = (scan: ScanRecord): Record<string, unknown> =>
  isRecord(scan.summary) ? scan.summary : {};

const safeNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;

const outcomeStatus = (status: ScanRecord["status"]): ScanOutcome["status"] =>
  status === "completed"
    ? "completed"
    : status === "stopped-deadline"
      ? "stopped-deadline"
      : "stopped-manual";

const exitReason = (
  status: ScanRecord["status"],
): "completed" | "failed" | "aborted" =>
  status === "completed"
    ? "completed"
    : status === "failed"
      ? "failed"
      : "aborted";

const findingsOf = (
  findings: readonly Finding[],
  files: readonly ConsolidatedFileRow[],
  scan: ScanRecord,
  judgments: ReturnType<ReturnType<typeof openHistory>["judgments"]>,
): readonly Finding[] => {
  const expectedJudgeFp =
    scan.request?.judge === "jev" &&
    scan.request.detectors.includes(historicJevFingerprint())
      ? historicJevFingerprint()
      : undefined;
  return applyJudgmentOverlay(findings, files, judgments, expectedJudgeFp);
};

const outcomeOf = (
  scan: ScanRecord,
  persisted: Record<string, unknown>,
  coverage: Readonly<Record<DetectorId, StreamCoverage>>,
  usage: NonNullable<ScanOutcome["usage"]>,
  timings: ScanTimings,
  findings: readonly Finding[],
  fileVerdicts: readonly FileVerdict[],
): ScanOutcome => {
  const end = scan.finishedAt ?? Date.now();
  const durationMs =
    safeNumber(persisted.durationMs) ?? Math.max(0, end - scan.startedAt);
  const piGate = decodeScanSummary(persisted).piGate;
  return {
    findings,
    files: fileVerdicts,
    coverage,
    diagnostics: [],
    usage,
    timings,
    durationMs,
    // Re-export keeps the resolved gate block — buildSummary reads it
    // off the outcome, same as a live run.
    ...(piGate === undefined ? {} : { piGateStatus: piGate.status }),
    ...(piGate?.usage === undefined ? {} : { piGateUsage: piGate.usage }),
    status: outcomeStatus(scan.status),
    progress: {
      done: scan.progressDone,
      total: scan.progressTotal,
      pending: Math.max(0, scan.progressTotal - scan.progressDone),
      perStream: coverage,
      phase: scan.status === "running" ? "scan" : "done",
    },
  };
};

const detectorVersionsOf = (
  scan: ScanRecord,
  findings: readonly Finding[],
): readonly string[] =>
  scan.request === undefined
    ? [...new Set(findings.map((finding) => finding.detectorVersion))]
    : scan.request.detectors.filter(
        (version) =>
          scan.request?.judge !== "jev" || version !== historicJevFingerprint(),
      );

const summaryOf = (
  scan: ScanRecord,
  findings: readonly Finding[],
  files: readonly FileVerdict[],
  coverage: Readonly<Record<DetectorId, StreamCoverage>>,
  usage: NonNullable<ScanOutcome["usage"]>,
  timings: ScanTimings,
  pi: ReturnType<typeof reportPiData>["pi"],
) =>
  buildSummary({
    target: scan.targetDir,
    generatedAt: new Date(scan.finishedAt ?? scan.startedAt).toISOString(),
    exitReason: exitReason(scan.status),
    reveal: scan.reveal,
    excerptMode: scan.reveal ? "not-stored" : "masked",
    configHash: scan.configHash,
    detectorVersions: detectorVersionsOf(scan, findings),
    outcome: outcomeOf(
      scan,
      persistedOf(scan),
      coverage,
      usage,
      timings,
      findings,
      files,
    ),
    pi,
  });

const buildPortableSummary = (
  store: ReturnType<typeof openHistory>,
  scanId: string,
) => {
  const scan = store.getScan(scanId);
  if (scan === undefined) {
    throw new ReportExportError("scan-not-found", "history: scan not found");
  }
  const persisted = persistedOf(scan);
  const usage = validatedUsage(persisted);
  const files = store.consolidatedFiles(scanId);
  const coverage = coverageFromFiles(files) as Readonly<
    Record<DetectorId, StreamCoverage>
  >;
  const findings = findingsOf(
    store.consolidatedFindings(scanId),
    files,
    scan,
    store.judgments(scanId),
  );
  const { pi, timings } = reportPiData(scan, persisted, files, findings, usage);
  const fileVerdicts = verdictsOf(files, findings);
  const summary = summaryOf(
    scan,
    findings,
    fileVerdicts,
    coverage,
    usage,
    timings,
    pi,
  );
  return { scan, findings, files: fileVerdicts, summary, pi };
};

export const readPortablePayload = (
  path: string,
  scanId: string,
): ReturnType<typeof buildPortableSummary> => {
  const store = openHistory(path);
  try {
    return buildPortableSummary(store, scanId);
  } finally {
    store.close();
  }
};
