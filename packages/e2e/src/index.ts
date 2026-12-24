/** E2E package barrel: the corpus builder, the golden-scan harness and the
 * retrying temp-dir teardown shared by the e2e suites, plus the scale-smoke budget. The pinned constants
 * keep golden ids and timestamps byte-identical across runs. */
export { buildCorpus } from "./build-corpus.js";
export type { CorpusScanRun } from "./e2e-harness.js";
export {
  createCorpusDetectors,
  E2E_CONFIG_HASH,
  E2E_DETECTOR_VERSION,
  E2E_GENERATED_AT,
  E2E_HTML_TEMPLATE,
  E2E_STREAMS,
  runCorpusScan,
  writeScanReport,
} from "./e2e-harness.js";
export { CORPUS_DOMAINS } from "./recall/recall-bank/recall-bank.fixture.js";
export {
  FIRST_NAMES,
  githubTokenCrc,
  innValid,
  PATRONYMICS,
  snilsValid,
  SURNAMES,
} from "./recall/recall-bank/recall-bank.fixture.js";
export {
  parseGitleaksReport,
  parseTrufflehogReport,
} from "./recall/recall-compare/recall-compare-parse.js";
export type {
  ComparisonInput,
  ComparisonRow,
} from "./recall/recall-compare/recall-compare-render.js";
export {
  comparisonMarkdown,
  credentialRowPrefix,
} from "./recall/recall-compare/recall-compare-render.js";
export type { ToolRun, ToolVersions } from "./recall/recall-compare/recall-compare-run.js";
export {
  GITLEAKS_ARCHIVE_DEPTH,
  runGitleaks,
  runTrufflehog,
  toolVersions,
} from "./recall/recall-compare/recall-compare-run.js";
export type {
  BuiltRecallCorpus,
  WrittenRecallCorpus,
} from "./recall/recall-corpus/recall-corpus.js";
export {
  buildRecallCorpus,
  RECALL_DEFAULT_SEED,
  writeRecallCorpus,
} from "./recall/recall-corpus/recall-corpus.js";
export { commitRecallCorpus } from "./recall/recall-corpus/recall-git.js";
export type { RecallLabel } from "./recall/recall-corpus/recall-types.js";
export type { LiveReport } from "./recall/recall-metrics/recall-live-report.js";
export { parseLiveReport } from "./recall/recall-metrics/recall-live-report.js";
export type {
  MatchResult,
  ObservedFinding,
  RecallStream,
} from "./recall/recall-metrics/recall-match.js";
export { categoryOf, matchFindings, streamFindings } from "./recall/recall-metrics/recall-match.js";
export type {
  RecallInput,
  RecallReport,
  StreamMetrics,
} from "./recall/recall-metrics/recall-metrics.js";
export { computeRecallReport } from "./recall/recall-metrics/recall-metrics.js";
export { scanOss } from "./recall/recall-metrics/recall-oss-scan.js";
export {
  missedLabelLines,
  reportJson,
  reportMarkdown,
  writeRecallReport,
} from "./recall/recall-metrics/recall-report.js";
export { checkBudget, SCALE_SMOKE_BUDGET } from "./scale-budget.js";
export { removeTempDir } from "./temp-dir.js";
