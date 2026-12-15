// E2E harness: deterministic regex detectors behind the real Detector
// port, plus the composition the golden test shares — real
// git-discovery/file-source adapters, the orchestrator's runScan and the
// report writer. No network, no gitleaks, no pi: every "stream" is a
// local pattern table producing RawFindingInputs the pipeline then
// normalizes, masks, fuses and reports exactly as in production.

import type {
  Confidence,
  Detector,
  DetectorId,
  DetectorInput,
  DetectorResult,
  FindingKind,
  FindingSpan,
  GroupCompleted,
  MaskEdge,
  PiReportData,
  RawFindingInput,
  ScanConfig,
  ScanOutcome,
  ScanPhase,
} from "@codescan/core";
import {
  createNullCacheStore,
  DEFAULT_AGW_CONCURRENCY,
  DEFAULT_FILES_CONCURRENCY,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_OSS_CONCURRENCY,
  DEFAULT_PI_CONCURRENCY,
  listTrackedFiles,
  readFileItem,
  runScan,
} from "@codescan/core";
import { buildSummary, writeReport } from "@codescan/report";

/** Fixed detector version — part of finding detectorVersion and the
 * cache key; pinned so golden ids stay stable. */
export const E2E_DETECTOR_VERSION = "e2e-1.0.0";

/** Fixed config hash — a real deployment hashes the stream config; the
 * golden corpus has a single frozen configuration. */
export const E2E_CONFIG_HASH = "e2e-golden-corpus-v1";

/** Fixed report timestamp — generatedAt is the only wall-clock field in
 * the artifacts; pinning it keeps two runs byte-identical. */
export const E2E_GENERATED_AT = "2026-01-01T00:00:00.000Z";

/** Fixed clock — durationMs = 0 in every run's summary. */
const E2E_NOW_MS = 0;

/** Enabled streams: a builtin-id pair — "oss" covers secrets, domains
 * and markers the way gitleaks does, "agw" covers person names. */
export const E2E_STREAMS: readonly DetectorId[] = ["oss", "agw"];

/** The golden corpus never enables the pi stream — its report
 * block states that honestly: zero eligibility counters and the mandated
 * `piProvenance: null` (Pi-disabled), not a synthesized coverage shape. */
const E2E_PI_DISABLED: PiReportData = {
  piCoverage: {
    mode: "full",
    eligible: 0,
    selected: 0,
    checked: 0,
    notSelected: 0,
    errors: 0,
    technicalSkipped: 0,
    calls: 0,
  },
  piProvenance: null,
};

/** Minimal viewer shell — writeReport substitutes REPORT_JSON_MARKER
 * with the embedded findings document. */
export const E2E_HTML_TEMPLATE =
  '<!doctype html><html><head><meta charset="utf-8"><title>e2e</title></head>' +
  "<body><script>globalThis.__SCAN_REPORT__ = __REPORT_JSON__;</script></body></html>";

interface CorpusRule {
  readonly kind: FindingKind;
  readonly pattern: RegExp;
  readonly confidence: Confidence;
}

/** 1-based line of a char index — split count, no scan state. */
const lineOf = (text: string, index: number): number => text.slice(0, index).split("\n").length;

const spanOf = (text: string, index: number, length: number): FindingSpan => ({
  startLine: lineOf(text, index),
  endLine: lineOf(text, index + length - 1),
});

/** Runs the rule table over decoded text — the whole file, exactly the
 * decoded form detectors see after the cp1251/binary pipeline. */
const scanText = (text: string, rules: readonly CorpusRule[]): readonly RawFindingInput[] =>
  rules.flatMap((rule) =>
    [...text.matchAll(rule.pattern)].map((match) => ({
      kind: rule.kind,
      excerpt: match[0],
      span: spanOf(text, match.index, match[0].length),
      confidence: rule.confidence,
      detectorVersion: E2E_DETECTOR_VERSION,
    })),
  );

const regexDetector = (id: DetectorId, rules: readonly CorpusRule[]): Detector => ({
  id,
  version: E2E_DETECTOR_VERSION,
  scan: (input: DetectorInput): Promise<DetectorResult> =>
    Promise.resolve({
      status: "ok",
      findings: scanText(input.item.text, rules),
    }),
});

const OSS_RULES: readonly CorpusRule[] = [
  {
    kind: "credential-secret",
    pattern: /e2e_secret_[A-Za-z0-9]{20,}/g,
    confidence: "high",
  },
  {
    kind: "internal-domain",
    pattern: /intranet\.northwind\.example/g,
    confidence: "high",
  },
  {
    kind: "confidentiality-marker",
    pattern: /Коммерческая тайна/g,
    confidence: "high",
  },
];

const AGW_RULES: readonly CorpusRule[] = [
  {
    kind: "person-name",
    pattern: /[А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+/g,
    confidence: "medium",
  },
  {
    kind: "person-name",
    pattern: /[А-ЯЁ][а-яё]+ [А-ЯЁ]\. ?[А-ЯЁ]\./g,
    confidence: "low",
  },
];

/** The two fake streams — deterministic, regex-based, one rule table per
 * bookmark group. */
export const createCorpusDetectors = (): readonly Detector[] => [
  regexDetector("oss", OSS_RULES),
  regexDetector("agw", AGW_RULES),
];

export interface CorpusScanRun {
  readonly config: ScanConfig;
  readonly outcome: ScanOutcome;
  /** Every progress snapshot's phase, in emission order. */
  readonly phases: readonly ScanPhase[];
  /** onGroupCompleted events — one per group with a fresh outcome this
   * run (checked, skipped or errored streams); fully resumed groups
   * emit nothing. */
  readonly groups: readonly GroupCompleted[];
}

/** Sink for the callback-driven runScan API: the collected values in emission order. */
const collector = <T>(): { readonly values: readonly T[]; readonly push: (value: T) => void } => {
  const values: T[] = [];
  return {
    values,
    push: (value: T): void => {
      Reflect.apply(Array.prototype.push, values, [value]);
    },
  };
};

const scanConfigOf = (corpusDir: string, reveal: boolean, maskEdge?: MaskEdge): ScanConfig => ({
  targetDir: corpusDir,
  streams: E2E_STREAMS,
  maxFileBytes: DEFAULT_MAX_FILE_BYTES,
  concurrency: {
    files: DEFAULT_FILES_CONCURRENCY,
    agw: DEFAULT_AGW_CONCURRENCY,
    pi: DEFAULT_PI_CONCURRENCY,
    oss: DEFAULT_OSS_CONCURRENCY,
  },
  reveal,
  ...(maskEdge === undefined ? {} : { maskEdge }),
  cacheEnabled: false,
  configHash: E2E_CONFIG_HASH,
});

/**
 * One full scan of the corpus: real discovery, real file-source
 * (cp1251/binary/size handling included), fake detectors, null cache,
 * fixed clock. files/agw/oss concurrency come from the production
 * defaults — files lane is 16-way parallel.
 */
export const runCorpusScan = async (
  corpusDir: string,
  reveal: boolean,
  maskEdge?: MaskEdge,
): Promise<CorpusScanRun> => {
  const phases = collector<ScanPhase>();
  const groups = collector<GroupCompleted>();
  const config = scanConfigOf(corpusDir, reveal, maskEdge);
  const outcome = await runScan(config, {
    detectors: createCorpusDetectors(),
    discovery: { list: (dir) => listTrackedFiles(dir) },
    fileSource: { read: (entry, opts) => readFileItem(entry, opts) },
    cache: createNullCacheStore(),
    now: () => E2E_NOW_MS,
    monotonicNow: () => 0,
    onProgress: (progress) => {
      phases.push(progress.phase);
    },
    onGroupCompleted: (group) => {
      groups.push(group);
    },
  });
  return { config, outcome, phases: phases.values, groups: groups.values };
};

/** Writes the report artifacts for a run — the same composition as
 * the CLI (buildSummary + writeReport), with pinned generatedAt. */
export const writeScanReport = async (
  outDir: string,
  run: CorpusScanRun,
): Promise<readonly string[]> =>
  writeReport(outDir, {
    findings: run.outcome.findings,
    files: run.outcome.files,
    summary: buildSummary({
      target: run.config.targetDir,
      generatedAt: E2E_GENERATED_AT,
      exitReason: run.outcome.status === "completed" ? "completed" : "aborted",
      reveal: run.config.reveal,
      configHash: run.config.configHash,
      detectorVersions: E2E_STREAMS.map((id) => `${id}@${E2E_DETECTOR_VERSION}`),
      outcome: run.outcome,
      pi: E2E_PI_DISABLED,
    }),
    htmlTemplate: E2E_HTML_TEMPLATE,
    target: run.config.targetDir,
    pi: E2E_PI_DISABLED,
    maskEdge: run.config.maskEdge,
  });
