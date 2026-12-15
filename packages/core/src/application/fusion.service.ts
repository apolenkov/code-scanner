import type {
  Confidence,
  DetectorId,
  FindingKind,
  Severity,
} from "../domain/baseline/finding-kind.js";
import { CONFIDENCES, FINDING_KINDS } from "../domain/baseline/finding-kind.js";
import type { Finding, FindingEngineId, FindingRuleId, FindingSpan } from "../domain/finding.js";
import {
  FINDING_ENGINE_IDS,
  isDetectorVersionSafe,
  isFindingRuleId,
  isFindingSpan,
  stableFindingId,
} from "../domain/finding.js";
import { compareStrings } from "./cache-deferred/compare.js";
import type { RawFindingInput } from "./detector.port.js";
import { type MaskEdge, maskExcerpt } from "./masking.service.js";
import { mergePiReviews } from "./pi-coverage/pi-review-merge.js";

export type { RawFindingInput };

// Finding normalization + fusion (spec finding-model: "normalized schema",
// "severity and confidence", "fusion/dedupe"). Pure functions without I/O —
// detectors emit RawFindingInput, the orchestrator assembles Finding[] and
// deduplicates via fuseFindings. RawFindingInput lives in detector.port —
// it is the detector contract, not a fusion detail.

/** Normalization context: file, source detector, the `--reveal` mode and
 * the excerpt mask width. */
export interface NormalizeContext {
  /** Repo-relative POSIX path. */
  readonly path: string;
  readonly detector: DetectorId;
  readonly reveal: boolean;
  /** Visible characters at each excerpt edge; absent means the default. */
  readonly maskEdge?: MaskEdge;
}

/** Canonical line marker of a file-level finding (as in stableFindingId). */
const FILE_LEVEL_LINE = 0;

const uniqueSorted = <T extends string>(values: readonly T[]): T[] =>
  Array.from(new Set(values)).toSorted(compareStrings);

const LEVEL_RANK: Readonly<Record<Severity, number>> = {
  low: 0,
  medium: 1,
  high: 2,
};

const maxLevel = <T extends Severity>(a: T, b: T): T => (LEVEL_RANK[a] >= LEVEL_RANK[b] ? a : b);

/**
 * Base severity per kind (design D7): secrets and markers — high,
 * internal domain — medium, names and other AGW entities — low.
 */
const BASE_SEVERITY: Readonly<Record<FindingKind, Severity>> = {
  "person-name": "low",
  "internal-domain": "medium",
  "credential-secret": "high",
  "confidentiality-marker": "high",
  "agw-entity": "low",
  "classifier-sensitive": "medium",
  "personal-data": "low",
  "corporate-sensitive": "medium",
};

/**
 * Finding severity: max(kind base, confidence). Confirmation by a second
 * stream or the roster raises confidence, hence severity — as the spec
 * requires ("person-name regex-only → low, roster/agw/pi-confirm →
 * medium/high").
 */
export const severityFor = (kind: FindingKind, confidence: Confidence): Severity =>
  maxLevel(BASE_SEVERITY[kind], confidence);

/** A hostile detectorVersion (control bytes, unbounded) collapses to
 * "unknown" — it lands in history rows and the report verbatim. The
 * read-boundary rejection contract lives in domain/finding.ts. */
export const safeDetectorVersion = (version: unknown): string =>
  isDetectorVersionSafe(version) ? version : "unknown";

/** Untrusted-input gate at normalization: a raw finding whose enum or
 * range fields do not hold is dropped (with a `finding-invalid`
 * diagnostic), never fused or persisted. detectorVersion is clamped by
 * {@link safeDetectorVersion} instead of dropping the finding. */
export const isValidRawFinding = (input: unknown): input is RawFindingInput => {
  if (typeof input !== "object" || input === null) {
    return false;
  }
  const candidate = input as Partial<RawFindingInput>;
  return (
    (FINDING_KINDS as readonly string[]).includes(candidate.kind ?? "") &&
    (CONFIDENCES as readonly string[]).includes(candidate.confidence ?? "") &&
    typeof candidate.excerpt === "string" &&
    (candidate.span === undefined || isFindingSpan(candidate.span))
  );
};

/**
 * Normalizes a raw detector finding into {@link Finding}: stable id
 * (file+kind+line+detector), single path/detector, derived severity,
 * excerpt masked unless `--reveal`.
 */
export const normalizeFinding = (input: RawFindingInput, context: NormalizeContext): Finding => ({
  id: stableFindingId(
    context.path,
    input.kind,
    input.span?.startLine ?? FILE_LEVEL_LINE,
    context.detector,
  ),
  paths: [context.path],
  kind: input.kind,
  detectors: [context.detector],
  ...(input.engine === undefined || !FINDING_ENGINE_IDS.includes(input.engine)
    ? {}
    : { engines: [input.engine] }),
  ...(input.ruleId === undefined || !isFindingRuleId(input.ruleId) ? {} : { ruleId: input.ruleId }),
  severity: severityFor(input.kind, input.confidence),
  ...(input.span === undefined ? {} : { span: input.span }),
  excerpt: maskExcerpt(input.excerpt, context.reveal, context.maskEdge),
  confidence: input.confidence,
  detectorVersion: safeDetectorVersion(input.detectorVersion),
});

/** Dedupe-group key: canonical file (paths[0]) + kind.
 * A JSON tuple — without a separator two kinds could collide on suffixes. */
const groupKey = (finding: Finding): string =>
  JSON.stringify([finding.paths[0] ?? "", finding.kind]);

type SpannedFinding = Finding & { readonly span: FindingSpan };

const isSpanned = (finding: Finding): finding is SpannedFinding => finding.span !== undefined;

const compareBySpan = (a: SpannedFinding, b: SpannedFinding): number =>
  a.span.startLine - b.span.startLine || a.span.endLine - b.span.endLine;

/**
 * Splits findings sorted by startLine into clusters of transitively
 * overlapping spans: while startLine ≤ the cluster's right edge, the
 * finding joins and the edge extends.
 */
interface ClusterState {
  readonly starts: readonly number[];
  readonly end: number;
}

const addToClusters = (
  state: ClusterState,
  finding: SpannedFinding,
  index: number,
): ClusterState => {
  if (state.starts.length === 0 || finding.span.startLine > state.end) {
    return { starts: [...state.starts, index], end: finding.span.endLine };
  }
  return { starts: state.starts, end: Math.max(state.end, finding.span.endLine) };
};

const clusterByOverlap = (findings: readonly SpannedFinding[]): readonly (readonly Finding[])[] => {
  const final = findings.reduce<ClusterState>(addToClusters, { starts: [], end: 0 });
  return final.starts.map((start, position) =>
    findings.slice(start, final.starts[position + 1] ?? findings.length),
  );
};

/** Splits a group (same paths[0]+kind) into merge clusters: overlapping
 * spans merge; spanless findings merge only among themselves. */
const splitClusters = (members: readonly Finding[]): readonly (readonly Finding[])[] => {
  const spanned = members.filter(isSpanned).toSorted(compareBySpan);
  const spanless = members.filter((member) => member.span === undefined);
  return [...clusterByOverlap(spanned), ...(spanless.length === 0 ? [] : [spanless])];
};

const headOf = (members: readonly Finding[]): Finding => {
  const head = members[0];
  if (head === undefined) {
    throw new Error("fuseFindings: merge cluster must be non-empty");
  }
  return head;
};

/** The longest excerpt; on equal length — the lexicographically smaller
 * one (determinism independent of input order). */
const pickExcerpt = (best: string, candidate: string): string =>
  candidate.length > best.length || (candidate.length === best.length && candidate < best)
    ? candidate
    : best;

const mergedSpan = (members: readonly Finding[]): FindingSpan | undefined => {
  const spans = members.flatMap(({ span }) => (span === undefined ? [] : [span]));
  const first = spans[0];
  if (first === undefined) return undefined;
  return spans.slice(1).reduce<FindingSpan>(
    (acc, span) => ({
      startLine: Math.min(acc.startLine, span.startLine),
      endLine: Math.max(acc.endLine, span.endLine),
    }),
    { startLine: first.startLine, endLine: first.endLine },
  );
};

/** Minimum detector count that raises confidence to medium. */
const MULTI_DETECTOR_MIN = 2;
const CONFIDENCE_FLOOR_ON_BOOST: Confidence = "medium";

const mergedConfidence = (members: readonly Finding[], detectorCount: number): Confidence => {
  const highest = members.map((member) => member.confidence).reduce(maxLevel, "low");
  return detectorCount >= MULTI_DETECTOR_MIN
    ? maxLevel(highest, CONFIDENCE_FLOOR_ON_BOOST)
    : highest;
};

/**
 * Merges a cluster of findings into one (spec: union detectors, max
 * severity, span union). The id is recomputed deterministically — the
 * alphabetically first detector as "primary".
 */
const enginesOf = (members: readonly Finding[]): readonly FindingEngineId[] =>
  uniqueSorted(members.flatMap((member) => member.engines ?? []));

const ruleIdsOf = (members: readonly Finding[]): readonly FindingRuleId[] =>
  uniqueSorted(members.flatMap((member) => (member.ruleId === undefined ? [] : [member.ruleId])));

const mergeCluster = (members: readonly Finding[]): Finding => {
  const { kind } = headOf(members);
  const detectors = uniqueSorted(members.flatMap((member) => member.detectors));
  const engines = enginesOf(members);
  const ruleIds = ruleIdsOf(members);
  const paths = uniqueSorted(members.flatMap((member) => member.paths));
  // Spec "severity and confidence": severity is derived from
  // kind+confidence. Confirmation by a second detector raises confidence
  // → recompute, not max(inputs): otherwise person-name low+low would
  // give medium-confidence but low-severity — a state severityFor never
  // produces.
  const confidence = mergedConfidence(members, detectors.length);
  const span = mergedSpan(members);
  const piReviews = mergePiReviews(members);
  const ruleId = ruleIds.length === 1 ? ruleIds[0] : undefined;
  return {
    id: stableFindingId(
      paths[0] ?? "",
      kind,
      span?.startLine ?? FILE_LEVEL_LINE,
      detectors[0] ?? "oss",
    ),
    paths,
    kind,
    detectors,
    ...(engines.length === 0 ? {} : { engines }),
    ...(ruleId === undefined ? {} : { ruleId }),
    severity: severityFor(kind, confidence),
    ...(span === undefined ? {} : { span }),
    excerpt: members.map((member) => member.excerpt).reduce(pickExcerpt, ""),
    confidence,
    detectorVersion: uniqueSorted(members.map((member) => member.detectorVersion)).join("+"),
    ...(piReviews.length === 0 ? {} : { piReviews }),
  };
};

const compareFindings = (a: Finding, b: Finding): number =>
  compareStrings(a.paths[0] ?? "", b.paths[0] ?? "") ||
  compareStrings(a.kind, b.kind) ||
  (a.span?.startLine ?? FILE_LEVEL_LINE) - (b.span?.startLine ?? FILE_LEVEL_LINE) ||
  compareStrings(a.id, b.id);

/**
 * Fusion/dedupe (spec finding-model): findings with equal (paths[0],
 * kind) and overlapping spans — or both spanless — merge. Findings of
 * different kinds or from different files never merge. The input is not
 * mutated; the output is deterministically sorted by (path, kind, line,
 * id).
 */
const validateFindings = (findings: readonly Finding[]): void => {
  findings.forEach((finding) => {
    // Model invariant: a finding always has at least one path and one
    // detector — empty arrays are a contract violation, not a "default".
    if (finding.paths.length === 0 || finding.detectors.length === 0) {
      throw new Error(`fuseFindings: finding ${finding.id} has empty paths/detectors`);
    }
  });
};

export const fuseFindings = (findings: readonly Finding[]): readonly Finding[] => {
  validateFindings(findings);
  const groups = Map.groupBy(findings, groupKey);
  return [...groups.values()]
    .flatMap((members) =>
      splitClusters(members).map((cluster) =>
        cluster.length === 1 ? headOf(cluster) : mergeCluster(cluster),
      ),
    )
    .toSorted(compareFindings);
};
