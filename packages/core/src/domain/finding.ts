import type {
  Confidence,
  DetectorId,
  FindingKind,
  Severity,
} from "./finding-kind.js";
import { sha256Hex } from "./sha256.js";

/** Length of the truncated hex finding id (64 bits of entropy — enough
 * against collisions at repository scale; the spec requires [:16]). */
const ID_HEX_LENGTH = 16;

export const FINDING_ENGINE_IDS = ["fio", "gitleaks"] as const;
export type FindingEngineId = (typeof FINDING_ENGINE_IDS)[number];

export const FINDING_RULE_IDS = [
  "corp-internal-domain",
  "corp-confidentiality-marker",
] as const;
export type FindingRuleId = (typeof FINDING_RULE_IDS)[number];

export const isFindingRuleId = (value: string): value is FindingRuleId =>
  (FINDING_RULE_IDS as readonly string[]).includes(value);

/** Line-based finding range (1-based, both bounds inclusive). */
export interface FindingSpan {
  readonly startLine: number;
  readonly endLine: number;
}

export const PI_REVIEW_VERDICTS = ["confirm", "dispute", "uncertain"] as const;
export type PiReviewVerdict = (typeof PI_REVIEW_VERDICTS)[number];

export const PI_REVIEW_REASON_CODES = [
  "supported",
  "false-positive",
  "wrong-kind",
  "ambiguous",
  "insufficient-evidence",
] as const;
export type PiReviewReasonCode = (typeof PI_REVIEW_REASON_CODES)[number];

/** Runtime identity for review provenance; a route fingerprint is not a
 * model revision and must never be used as one. */
export interface PiReviewProvenance {
  readonly providerId: string;
  readonly modelId: string;
  readonly modelRevision: string;
  readonly routeFingerprint: string;
  readonly detectorVersion: string;
  readonly contractVersion: "pi-review-v1";
}

/** Safe, quote-free Pi review attached to a fused finding. */
export interface PiFindingReview {
  readonly sourceId: string;
  /** Stable ID before fusion; finding.id may be a merged ID. */
  readonly findingId: string;
  readonly sourceDetector: DetectorId;
  readonly verdict: PiReviewVerdict;
  readonly reason: PiReviewReasonCode;
  readonly span: FindingSpan;
  readonly provenance: PiReviewProvenance;
}

/** Untrusted-span gate shared by normalization, the cache envelope, and
 * history rows: exactly startLine/endLine, integer, 1-based, non-inverted. */
export const isFindingSpan = (value: unknown): value is FindingSpan =>
  typeof value === "object" &&
  value !== null &&
  Object.keys(value).length === 2 &&
  Number.isInteger((value as FindingSpan).startLine) &&
  Number.isInteger((value as FindingSpan).endLine) &&
  (value as FindingSpan).startLine >= 1 &&
  (value as FindingSpan).endLine >= (value as FindingSpan).startLine;

/** Normalized finding — the only shape detectors emit
 * (spec finding-model: "normalized finding schema"). */
export interface Finding {
  /** Stable hash — see stableFindingId. */
  readonly id: string;
  /** All repo-relative paths of the sha256 duplicate group. */
  readonly paths: readonly string[];
  readonly kind: FindingKind;
  /** Detectors that confirmed the finding (fusion union). */
  readonly detectors: readonly DetectorId[];
  /** Safe underlying engine identifiers; absent for legacy or unknown sources. */
  readonly engines?: readonly FindingEngineId[];
  /** Allowlisted built-in corporate rule ID; absent for other or legacy findings. */
  readonly ruleId?: FindingRuleId;
  readonly severity: Severity;
  /** Absent for file-level findings. */
  readonly span?: FindingSpan;
  /** Already-masked fragment (see masking.service). */
  readonly excerpt: string;
  readonly confidence: Confidence;
  readonly detectorVersion: string;
  readonly piReviews?: readonly PiFindingReview[];
}

/** A persisted detectorVersion is printable ASCII, bounded — adapter
 * text with control bytes or arbitrary length fails this gate. Read
 * boundaries (cache envelope, history rows) treat a failing value as
 * corruption; normalization clamps to "unknown" instead. */
export const DETECTOR_VERSION_PATTERN = /^[\x20-\x7E]{1,128}$/;

export const isDetectorVersionSafe = (value: unknown): value is string =>
  typeof value === "string" && DETECTOR_VERSION_PATTERN.test(value);

/** Plain-object gate (not null, not an array) shared by every persisted-JSON
 * decoder, so no module keeps its own copy. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const SAFE_IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
const PROVENANCE_KEYS: ReadonlySet<string> = new Set([
  "providerId",
  "modelId",
  "modelRevision",
  "routeFingerprint",
  "detectorVersion",
  "contractVersion",
]);

const isSafeIdentity = (value: unknown): value is string =>
  typeof value === "string" &&
  (value === "unknown" || SAFE_IDENTITY.test(value));

/** The one decoder of persisted or detector-supplied Pi provenance: exact
 * key set, safe identity tokens, safe detector version, known contract.
 * Returns a fresh object, or undefined for anything else. */
export const parsePiReviewProvenance = (
  value: unknown,
): PiReviewProvenance | undefined => {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== PROVENANCE_KEYS.size ||
    !Object.keys(value).every((key) => PROVENANCE_KEYS.has(key)) ||
    !isSafeIdentity(value.providerId) ||
    !isSafeIdentity(value.modelId) ||
    !isSafeIdentity(value.modelRevision) ||
    !isSafeIdentity(value.routeFingerprint) ||
    !isDetectorVersionSafe(value.detectorVersion) ||
    value.contractVersion !== "pi-review-v1"
  ) {
    return undefined;
  }
  return {
    providerId: value.providerId,
    modelId: value.modelId,
    modelRevision: value.modelRevision,
    routeFingerprint: value.routeFingerprint,
    detectorVersion: value.detectorVersion,
    contractVersion: value.contractVersion,
  };
};

/**
 * Stable finding id: the first 16 hex chars of sha256 over a canonical
 * serialization (file + kind + startLine + detector). The serialization
 * channel is a JSON array so no pair of values can collide on a single
 * input ("a:b" + 1 ≠ "a" + "b:1" — there is no separator as such).
 * For file-level findings without a span, startLine = 0.
 */
export const stableFindingId = (
  path: string,
  kind: FindingKind,
  startLine: number,
  detector: DetectorId,
): string =>
  sha256Hex(JSON.stringify([path, kind, startLine, detector])).slice(
    0,
    ID_HEX_LENGTH,
  );
