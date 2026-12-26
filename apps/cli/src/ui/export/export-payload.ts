// Rebuilds report data from a portable history snapshot; staging and publish live in export.ts.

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

import { applyJudgmentOverlay, historicJevFingerprint } from "../../judge/judge-overlay.js";
import { stoppedStreams, waitingStreams } from "../gates/stopped-streams.js";
import { coverageFromFiles } from "../read/read.js";
import { ReportExportError } from "./export-db.js";
import { reportPiData } from "./export-pi.js";
import { verdictsOf } from "./export-verdicts.js";

const validatedUsage = (persisted: unknown): NonNullable<ScanOutcome["usage"]> => {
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
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

const outcomeStatus = (status: ScanRecord["status"]): ScanOutcome["status"] => {
  if (status === "completed") return "completed";
  if (status === "stopped-deadline") return "stopped-deadline";
  return "stopped-manual";
};

const exitReason = (status: ScanRecord["status"]): "completed" | "failed" | "aborted" => {
  if (status === "completed") return "completed";
  if (status === "failed") return "failed";
  return "aborted";
};

interface FindingsOfInput {
  readonly findings: readonly Finding[];
  readonly files: readonly ConsolidatedFileRow[];
  readonly scan: ScanRecord;
  readonly judgments: ReturnType<ReturnType<typeof openHistory>["judgments"]>;
}

const findingsOf = ({ findings, files, scan, judgments }: FindingsOfInput): readonly Finding[] => {
  const expectedJudgeFp =
    scan.request?.judge === "jev" && scan.request.detectors.includes(historicJevFingerprint())
      ? historicJevFingerprint()
      : undefined;
  return applyJudgmentOverlay(findings, { files, judgments, expectedJudgeFp });
};

interface OutcomeOfInput {
  readonly scan: ScanRecord;
  readonly persisted: Record<string, unknown>;
  readonly coverage: Readonly<Record<DetectorId, StreamCoverage>>;
  readonly usage: NonNullable<ScanOutcome["usage"]>;
  readonly timings: ScanTimings;
  readonly findings: readonly Finding[];
  readonly fileVerdicts: readonly FileVerdict[];
}

const outcomeOf = ({
  scan,
  persisted,
  coverage,
  usage,
  timings,
  findings,
  fileVerdicts,
}: OutcomeOfInput): ScanOutcome => {
  const end = scan.finishedAt ?? Date.now();
  const durationMs = safeNumber(persisted.durationMs) ?? Math.max(0, end - scan.startedAt);
  return {
    findings,
    files: fileVerdicts,
    coverage,
    diagnostics: [],
    usage,
    timings,
    durationMs,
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

const detectorVersionsOf = (scan: ScanRecord, findings: readonly Finding[]): readonly string[] =>
  scan.request === undefined
    ? [...new Set(findings.map((finding) => finding.detectorVersion))]
    : scan.request.detectors.filter(
        (version) => scan.request?.judge !== "jev" || version !== historicJevFingerprint(),
      );

interface SummaryOfInput {
  readonly stopped: boolean;
  readonly scan: ScanRecord;
  readonly findings: readonly Finding[];
  readonly files: readonly FileVerdict[];
  readonly coverage: Readonly<Record<DetectorId, StreamCoverage>>;
  readonly usage: NonNullable<ScanOutcome["usage"]>;
  readonly timings: ScanTimings;
  readonly pi: ReturnType<typeof reportPiData>["pi"];
}

const summaryOf = ({
  scan,
  findings,
  files,
  coverage,
  usage,
  timings,
  pi,
  stopped,
}: SummaryOfInput) =>
  buildSummary({
    target: scan.targetDir,
    generatedAt: new Date(scan.finishedAt ?? scan.startedAt).toISOString(),
    exitReason: stopped ? "aborted" : exitReason(scan.status),
    reveal: scan.reveal,
    excerptMode: scan.reveal ? "not-stored" : "masked",
    configHash: scan.configHash,
    detectorVersions: detectorVersionsOf(scan, findings),
    outcome: outcomeOf({
      scan,
      persisted: persistedOf(scan),
      coverage,
      usage,
      timings,
      findings,
      fileVerdicts: files,
    }),
    pi,
  });

interface FindingsAndVerdictsInput {
  readonly store: ReturnType<typeof openHistory>;
  readonly scanId: string;
  readonly scan: ScanRecord;
  readonly files: readonly ConsolidatedFileRow[];
}

const findingsAndVerdicts = ({
  store,
  scanId,
  scan,
  files,
}: FindingsAndVerdictsInput): {
  readonly findings: readonly Finding[];
  readonly fileVerdicts: readonly FileVerdict[];
} => {
  const findings = findingsOf({
    findings: store.consolidatedFindings(scanId),
    files,
    scan,
    judgments: store.judgments(scanId),
  });
  return { findings, fileVerdicts: verdictsOf(files, findings) };
};

const buildPortableSummary = (store: ReturnType<typeof openHistory>, scanId: string) => {
  const scan = store.getScan(scanId);
  if (scan === undefined) {
    throw new ReportExportError("scan-not-found", "history: scan not found");
  }
  const persisted = persistedOf(scan);
  const usage = validatedUsage(persisted);
  const files = store.consolidatedFiles(scanId);
  const runs = store.scanRuns(scanId);
  const coverage = coverageFromFiles(files, stoppedStreams(scan, runs)) as Readonly<
    Record<DetectorId, StreamCoverage>
  >;
  const { findings, fileVerdicts } = findingsAndVerdicts({ store, scanId, scan, files });
  const { pi, timings } = reportPiData({ scan, summary: persisted, files, findings, usage });
  const skipped = scan.streamState?.skipped ?? [];
  const summary = summaryOf({
    stopped: waitingStreams({ skipped, streams: scan.streams, runs, files }).length > 0,
    scan,
    findings,
    files: fileVerdicts,
    coverage,
    usage,
    timings,
    pi,
  });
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
