import type { FindingSpan, RunOutcomeKind, ScanUsage } from "@codescan/core";
import type { ViewerFinding } from "@codescan/viewer";

import {
  isPiCoverage,
  isPiFileEvidence,
  isPiProvenance,
  isPiReview,
} from "../http-api/pi-report-guards.js";
import type {
  AddedStream,
  ApiFileRow,
  ApiScanDetail,
  ApiScanSummary,
  DoneDto,
  DriftInfo,
  FilesPage,
  FindingsPage,
  Health,
  PlannedFiles,
  ProgressDto,
  ScanListPage,
  ScanRequest,
  StreamCoverage,
  StreamRun,
} from "../types.js";
import { ensure } from "./api-context-guards.js";
import { hasOptionalGates } from "./api-gate-guards.js";
import {
  isArrayOf,
  isBoolean,
  isCount,
  isNumber,
  isRecord,
  isString,
  isStringArray,
  opt,
} from "./api-predicates.js";
import type { ExportResult, StopAck, StreamJob } from "./dashboard-api.js";

/** Structural guards for success payloads of the loopback contract.
 * A proxy, a stale bundle or a broken handler can still deliver junk —
 * `as T` casts would leak `undefined` fields into the model. Each `as*`
 * throws TypeError naming the route; the transport wraps it into
 * ApiError("invalid-response"). Type-only imports keep the core runtime
 * barrel (Node adapters) out of the browser bundle. */

const isCoverageMap = (value: unknown): value is Readonly<Record<string, StreamCoverage>> =>
  isRecord(value) &&
  Object.values(value).every(
    (coverage) =>
      isRecord(coverage) &&
      isNumber(coverage.checked) &&
      isNumber(coverage.skipped) &&
      isNumber(coverage.errors),
  );

const outcomeKinds: ReadonlySet<string> = new Set<RunOutcomeKind>([
  "waiting",
  "unverified",
  "running",
  "stopped",
  "skipped",
  "nothing-checked",
  "failed",
  "completed",
  "completed-with-errors",
]);
const isOutcome = (v: unknown): boolean =>
  isRecord(v) &&
  isString(v.kind) &&
  outcomeKinds.has(v.kind) &&
  isString(v.label) &&
  isString(v.headline) &&
  (v.progress === undefined ||
    (isRecord(v.progress) && isNumber(v.progress.done) && isNumber(v.progress.total))) &&
  isString(v.glyph) &&
  opt(v.waiting, isBoolean) &&
  opt(v.reason, isString);
const isScanSummary = (v: unknown): v is ApiScanSummary =>
  isRecord(v) &&
  isString(v.id) &&
  isString(v.targetDir) &&
  isString(v.repoName) &&
  (v.outcome === undefined || isOutcome(v.outcome)) &&
  opt(v.head, isString) &&
  isNumber(v.startedAt) &&
  opt(v.finishedAt, isNumber) &&
  isString(v.status) &&
  opt(v.stopReason, isString) &&
  opt(v.interrupted, isBoolean) &&
  isStringArray(v.streams) &&
  // Reduced wire shape ({done,total}); isProgress guards the full DTO.
  isRecord(v.progress) &&
  isNumber(v.progress.done) &&
  isNumber(v.progress.total) &&
  isScanCounts(v.counts) &&
  (v.coverage === undefined || isCoverageMap(v.coverage));

const isScanCounts = (v: unknown): boolean =>
  isRecord(v) && [v.findings, v.flagged, v.files].every(isNumber);

const isScanRun = (v: unknown): v is StreamRun =>
  isRecord(v) &&
  isNumber(v.runId) &&
  (v.kind === "scan" || v.kind === "stream") &&
  opt(v.detectorId, isString) &&
  opt(v.streamKey, isString) &&
  isString(v.status) &&
  isNumber(v.startedAt) &&
  opt(v.finishedAt, isNumber);

const isAddedStream = (v: unknown): v is AddedStream =>
  isRecord(v) && isString(v.detectorId) && isNumber(v.at);

const isScanRequest = (v: unknown): v is ScanRequest =>
  isRecord(v) &&
  isStringArray(v.streams) &&
  opt(v.ossTools, isStringArray) &&
  opt(v.judge, isString) &&
  opt(v.deadlineAt, isString) &&
  opt(v.detectors, isStringArray);

export const isProgress = (v: unknown): v is ProgressDto =>
  isRecord(v) &&
  (v.outcome === undefined || isOutcome(v.outcome)) &&
  [v.done, v.total].every(isNumber) &&
  isCoverageMap(v.perStream) &&
  (v.streamActivity === undefined ||
    (isRecord(v.streamActivity) && Object.values(v.streamActivity).every(isNumber))) &&
  isRecord(v.phase) &&
  isString(v.phase.name) &&
  opt(v.phase.detail, isString) &&
  isNumber(v.at) &&
  opt(v.files, isNumber) &&
  opt(v.checkedByAll, isCount) &&
  hasOptionalGates(v);

export const isDone = (v: unknown): v is DoneDto =>
  isRecord(v) && isString(v.status) && isNumber(v.at);

const isScanUsage = (v: unknown): v is ScanUsage =>
  isRecord(v) &&
  isRecord(v.piTokens) &&
  isNumber(v.piTokens.input) &&
  isNumber(v.piTokens.output) &&
  isNumber(v.piCalls) &&
  // ScanUsage requires it: without the check the guard narrows to a type
  // whose piAttempts is undefined at runtime.
  isNumber(v.piAttempts);

const isDetailLedger = (v: Record<string, unknown>): boolean =>
  opt(v.cachePermissionsWarning, isBoolean) &&
  isCoverageMap(v.coverage) &&
  opt(v.checkedByAll, isCount) &&
  (v.usage === null || isScanUsage(v.usage)) &&
  hasOptionalGates(v) &&
  isString(v.configHash) &&
  (v.request === null || isScanRequest(v.request)) &&
  isBoolean(v.reveal);

const isScanDetail = (v: unknown): v is ApiScanDetail =>
  isRecord(v) &&
  isDetailLedger(v) &&
  isArrayOf(v.addedStreams, isAddedStream) &&
  isArrayOf(v.runs, isScanRun) &&
  (v.activeJob === null || isProgress(v.activeJob)) &&
  isNumber(v.staleFindings) &&
  opt(v.headNow, isString) &&
  opt(v.filesChanged, isNumber) &&
  opt(v.piCoverage, isPiCoverage) &&
  (v.piProvenance === null || opt(v.piProvenance, isPiProvenance)) &&
  isScanSummary(v);

/** A span line number: a safe integer covers both finiteness and integrality. */
const isLineNumber = (value: unknown): value is number => Number.isSafeInteger(value);

/** Same gate as the core `isFindingSpan` — exactly startLine/endLine,
 * integer, 1-based, non-inverted bounds. Mirrored locally: a runtime core import would pull the Node
 * barrel into the browser bundle (local-copy convention). */
const isSpan = (v: unknown): v is FindingSpan =>
  isRecord(v) &&
  Object.keys(v).length === 2 &&
  isLineNumber(v.startLine) &&
  isLineNumber(v.endLine) &&
  v.startLine >= 1 &&
  v.endLine >= v.startLine;

const isFinding = (v: unknown): v is ViewerFinding =>
  isRecord(v) &&
  isString(v.id) &&
  isStringArray(v.paths) &&
  isString(v.kind) &&
  isStringArray(v.detectors) &&
  opt(v.engines, isStringArray) &&
  opt(v.ruleId, isString) &&
  isString(v.severity) &&
  opt(v.span, isSpan) &&
  isString(v.excerpt) &&
  isString(v.confidence) &&
  isString(v.detectorVersion) &&
  opt(
    v.piReviews,
    (value) => Array.isArray(value) && value.every((review) => isPiReview(review, isSpan)),
  );

const isApiFileRow = (v: unknown): v is ApiFileRow =>
  isRecord(v) &&
  isString(v.path) &&
  isString(v.sha256) &&
  isString(v.verdict) &&
  opt(v.skipReason, isString) &&
  opt(v.errorCode, isString) &&
  isPiFileEvidence(v) &&
  isRecord(v.streams) &&
  Object.values(v.streams).every(isString) &&
  (v.tools === undefined || (isRecord(v.tools) && Object.values(v.tools).every(isString)));

export { asStreamOptions } from "../http-api/stream-guards.js";

const isScanListPage = (v: unknown): v is ScanListPage =>
  isRecord(v) && isArrayOf(v.scans, isScanSummary) && isNumber(v.total);

const isFindingsPage = (v: unknown): v is FindingsPage =>
  isRecord(v) && isArrayOf(v.items, isFinding) && isNumber(v.total);

const isFilesPage = (v: unknown): v is FilesPage =>
  isRecord(v) && isArrayOf(v.items, isApiFileRow) && isNumber(v.total);
const isPlannedFiles = (v: unknown): v is PlannedFiles =>
  isRecord(v) && isStringArray(v.paths) && isBoolean(v.truncated);
const isDriftInfo = (v: unknown): v is DriftInfo =>
  isRecord(v) &&
  (v.headThen === null || isString(v.headThen)) &&
  (v.headNow === null || isString(v.headNow)) &&
  isNumber(v.filesAdded) &&
  isNumber(v.filesRemoved) &&
  isNumber(v.filesModified);

export const asHealth = (body: unknown): Health =>
  ensure(
    body,
    (v): v is Health => isRecord(v) && isBoolean(v.ok) && opt(v.context, isBoolean),
    "GET /health",
  );

export const asScanListPage = (body: unknown): ScanListPage =>
  ensure(body, isScanListPage, "GET /scans");

export const asScanDetail = (body: unknown): ApiScanDetail =>
  ensure(body, isScanDetail, "GET /scans/:id");

export const asFindingsPage = (body: unknown): FindingsPage =>
  ensure(body, isFindingsPage, "GET /scans/:id/findings");

export const asFilesPage = (body: unknown): FilesPage =>
  ensure(body, isFilesPage, "GET /scans/:id/files");
export const asPlanned = (body: unknown): PlannedFiles =>
  ensure(body, isPlannedFiles, "GET /scans/:id/planned");

export const asDriftInfo = (body: unknown): DriftInfo =>
  ensure(body, isDriftInfo, "GET /scans/:id/drift");

export const asStreamJob = (body: unknown): StreamJob =>
  ensure(body, (v): v is StreamJob => isRecord(v) && isNumber(v.jobId), "POST /scans/:id/streams");

export const asStopAck = (body: unknown): StopAck =>
  ensure(body, (v): v is StopAck => isRecord(v) && v.status === "stopping", "POST /scans/:id/stop");

export const asExportResult = (body: unknown): ExportResult =>
  ensure(
    body,
    (v): v is ExportResult => isRecord(v) && isString(v.outDir) && isStringArray(v.files),
    "POST /scans/:id/report",
  );
