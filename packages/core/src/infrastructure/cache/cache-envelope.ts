// Untrusted-envelope validation for the findings cache. The disk payload
// is untrusted input: the schema epoch is pinned, the key sets are
// strictly allowlisted and finding fields are checked against the domain
// vocabularies — anything else reads as a miss instead of leaking into
// fusion, history or a re-persisted envelope.

import { isSafeDiagnosticCode } from "../../application/detector-outcome/safe-diagnostic-codes.js";
import type { StoredDetectorResult } from "../../application/ports/detector.port.js";
import type { Finding } from "../../domain/finding/finding.js";
import {
  FINDING_ENGINE_IDS,
  isDetectorVersionSafe,
  isFindingRuleId,
  isFindingSpan,
  isRecord,
} from "../../domain/finding/finding.js";
import {
  CONFIDENCES,
  FINDING_KINDS,
  isDetectorId,
  SEVERITIES,
} from "../../domain/finding/finding-kind.js";

// v4 uses unique exclusive temp files so concurrent writers of the same key cannot collide.
export const CACHE_SCHEMA_VERSION = 4;

export interface CacheFileEnvelope {
  readonly schemaVersion: number;
  readonly diagnosticCodes?: readonly string[];
  readonly findings: readonly Finding[];
}

const hasOnlyKeys = (value: Record<string, unknown>, keys: ReadonlySet<string>): boolean =>
  Object.keys(value).every((key) => keys.has(key));

const ENVELOPE_KEYS: ReadonlySet<string> = new Set([
  "schemaVersion",
  "findings",
  "diagnosticCodes",
]);
const FINDING_KEYS: ReadonlySet<string> = new Set([
  "id",
  "paths",
  "kind",
  "detectors",
  "engines",
  "ruleId",
  "severity",
  "span",
  "excerpt",
  "confidence",
  "detectorVersion",
]);
const SPAN_KEYS: ReadonlySet<string> = new Set(["startLine", "endLine"]);

const FINDING_ENGINE_ID_SET: ReadonlySet<string> = new Set(FINDING_ENGINE_IDS);
const FINDING_KIND_SET: ReadonlySet<string> = new Set(FINDING_KINDS);
const CONFIDENCE_SET: ReadonlySet<string> = new Set(CONFIDENCES);
const SEVERITY_SET: ReadonlySet<string> = new Set(SEVERITIES);

const isValidSpan = (value: unknown): boolean =>
  value === undefined || (isRecord(value) && hasOnlyKeys(value, SPAN_KEYS) && isFindingSpan(value));

const isStringList = (value: unknown, nonEmpty: boolean): boolean =>
  Array.isArray(value) &&
  (!nonEmpty || value.length > 0) &&
  value.every((entry) => typeof entry === "string" && entry.length > 0);

const isDetectorList = (value: unknown): boolean =>
  Array.isArray(value) && value.length > 0 && value.every(isDetectorId);

const isEngineList = (value: unknown): boolean =>
  value === undefined ||
  (Array.isArray(value) &&
    value.every((engine) => typeof engine === "string" && FINDING_ENGINE_ID_SET.has(engine)));

const isRuleIdField = (value: unknown): boolean =>
  value === undefined || (typeof value === "string" && isFindingRuleId(value));

/** Finding-shape gate at the disk boundary: the envelope is
 * untrusted, so enum fields are checked against the domain vocabularies,
 * the key set is strictly allowlisted and spans must be sane integer
 * ranges — anything else reads as a miss instead of leaking into fusion
 * or history. */
const isFindingShaped = (value: unknown): value is Finding => {
  if (!isRecord(value) || !hasOnlyKeys(value, FINDING_KEYS)) {
    return false;
  }
  const candidate = value as unknown as Finding;
  return (
    typeof candidate.id === "string" &&
    candidate.id.length > 0 &&
    FINDING_KIND_SET.has(candidate.kind) &&
    SEVERITY_SET.has(candidate.severity) &&
    CONFIDENCE_SET.has(candidate.confidence) &&
    isDetectorVersionSafe(candidate.detectorVersion) &&
    typeof candidate.excerpt === "string" &&
    isStringList(candidate.paths, true) &&
    isDetectorList(candidate.detectors) &&
    isValidSpan(candidate.span) &&
    isEngineList(candidate.engines) &&
    isRuleIdField(candidate.ruleId)
  );
};

const isCacheEnvelope = (value: unknown): value is CacheFileEnvelope =>
  isRecord(value) &&
  hasOnlyKeys(value, ENVELOPE_KEYS) &&
  value.schemaVersion === CACHE_SCHEMA_VERSION &&
  (value.diagnosticCodes === undefined ||
    (Array.isArray(value.diagnosticCodes) &&
      value.diagnosticCodes.every(
        (code) => typeof code === "string" && isSafeDiagnosticCode(code),
      ))) &&
  Array.isArray(value.findings) &&
  value.findings.every(isFindingShaped);

export const parseEnvelope = (raw: string): StoredDetectorResult | undefined => {
  const parsed: unknown = JSON.parse(raw);
  if (!isCacheEnvelope(parsed)) {
    return undefined;
  }
  return {
    findings: parsed.findings,
    ...(parsed.diagnosticCodes === undefined ? {} : { diagnosticCodes: parsed.diagnosticCodes }),
  };
};
