import type {
  Finding,
  FindingEngineId,
  FindingSpan,
  PiFindingReview,
  PiReviewProvenance,
} from "../../domain/finding/finding.js";
import type { Confidence, DetectorId, FindingKind } from "../../domain/finding/finding-kind.js";
import type { FileItem, SkipReason } from "../../domain/verdict/file-item.js";

export type { PiSelectionReason } from "../../domain/verdict/verdict.js";

/**
 * Raw detector finding before normalization: the excerpt is not masked
 * yet, severity is unset — derived deterministically from kind+confidence.
 * The pipeline (not the adapter) calls normalizeFinding — so an adapter
 * cannot leak an unmasked excerpt into the report or the cache.
 */
export interface RawFindingInput {
  readonly kind: FindingKind;
  /** Original value/fragment — masked during normalization. */
  readonly excerpt: string;
  readonly span?: FindingSpan;
  readonly confidence: Confidence;
  readonly detectorVersion: string;
  /** Safe underlying engine identity when a stream has multiple engines. */
  readonly engine?: FindingEngineId;
  /** Raw rule ID; normalization drops values outside the built-in allowlist. */
  readonly ruleId?: string;
}

/** Input of a single detector call: a decoded file and a cancel token.
 * For path-only items (skipped by read pipeline — oversized, binary,
 * undecodable) `item.text`/`item.sha256` are empty; only detectors that
 * declare {@link Detector.scansSkipped} receive such inputs. */
export interface DetectorInput {
  readonly item: FileItem;
  readonly signal: AbortSignal;
  /** All paths of the identical-file group, including `item.path`; only
   * passed to a detector with {@link Detector.dependsOnPaths}. */
  readonly paths?: readonly string[];
  /** Set when the file was skipped by the read pipeline. */
  readonly skippedReason?: SkipReason;
}

/** A non-fatal file problem: part of the detector output was dropped, but
 * the run for this file is not failed (spec detector-pi-agent-prompt:
 * "findings are dropped, the file gets diagnostics"). */
export interface ScanDiagnostic {
  /** Stable machine code (e.g. "pi-verdict-invalid"). */
  readonly code: string;
  readonly message: string;
}

/** Token consumption of an external LLM detector per scan call;
 * the orchestrator sums it into summary.json (spec detector-pi-agent-accounting). */
export interface TokenUsage {
  readonly input: number;
  readonly output: number;
  /** Model invocations behind these tokens (retries included). Absent means
   * the detector does not report attempts; a call then counts as one. */
  readonly attempts?: number;
}

export interface DetectorSuccess {
  readonly status: "ok";
  /** Raw findings — normalizeFinding runs in the pipeline. */
  readonly findings: readonly RawFindingInput[];
  readonly diagnostics?: readonly ScanDiagnostic[];
  readonly usage?: TokenUsage;
}

/** The detector deliberately did not scan this file (own limits — e.g.
 * pi-file-too-large). Counted as stream "skipped" coverage. */
export interface DetectorSkipped {
  readonly status: "skipped";
  /** Stable machine reason (e.g. "pi-file-too-large"). */
  readonly reason: string;
  readonly diagnostics?: readonly ScanDiagnostic[];
  /** Tokens burned before the stop — still counted in the summary. */
  readonly usage?: TokenUsage;
}

/** Detector error — part of the contract, not an exception: scan() does
 * not throw; the pipeline still guards it (a throw becomes
 * "detector-unhandled" and never kills the run). */
export interface DetectorError {
  readonly status: "error";
  /** Stable machine error code (e.g. "agw-http-failed", "pi-timeout"). */
  readonly code: string;
  /** Human-readable detail (e.g. thrown message for "detector-unhandled"). */
  readonly message?: string;
  /** Raw findings obtained before or beside the failure (e.g. one engine of
   * a two-engine stream). Masked and reported like successful ones, but the
   * file is not checked: nothing is cached, resume scans it again. */
  readonly findings?: readonly RawFindingInput[];
  /** Secondary non-fatal notes (e.g. a cleanup failure alongside the
   * primary error) — sanitized through the code allowlist like any
   * other diagnostics before persisting. */
  readonly diagnostics?: readonly ScanDiagnostic[];
  /** Tokens burned before the failure — still counted in the summary. */
  readonly usage?: TokenUsage;
}

/** A finished stream result for one dedupe group — what resume lookups
 * and the findings cache carry under `<sha>|<streamKey>` / cache keys.
 * `findings: []` is valid checked-and-clean evidence; a missing entry
 * means the stream never completed (skipped/error/cancelled work never
 * produces a stored result). */
export interface StoredDetectorResult {
  readonly diagnosticCodes?: readonly string[];
  readonly findings: readonly Finding[];
  readonly piReviews?: readonly PiFindingReview[];
  readonly piReviewProvenance?: PiReviewProvenance;
}

export type DetectorResult = DetectorSuccess | DetectorSkipped | DetectorError;

/** Optional batch capability (spec scan-orchestration-packing "packing of small
 * files"): the detector accepts several small files in one call and
 * answers with one result per input, in input order. AGW declares it
 * always; Pi declares it in batch mode (`+batch` version) — on by
 * default since ADR 0011, off via `--no-pi-batch`. Budgets are UTF-8
 * bytes, an upper bound on UTF-16 units, so
 * the orchestrator plans without decoding; the detector still re-checks
 * real lengths and may split a batch. */
export interface DetectorBatching {
  /** Largest file (bytes) that may join a batch; larger ones go alone. */
  readonly maxItemBytes: number;
  /** Total bytes of one batch handed to `scanBatch`. */
  readonly maxBatchBytes: number;
  /** Limit dispatch to one detector request so completed batches can be persisted. */
  readonly maxMembers?: number;
  /** Never throws (like `scan`); a wrong result count is treated by the
   * orchestrator as `detector-unhandled` for every input. */
  scanBatch(inputs: readonly DetectorInput[]): Promise<readonly DetectorResult[]>;
}

/**
 * Detector port (spec detector-*): the single point where the agw/pi/oss
 * streams meet the orchestration. Adapters live in `@codescan/detectors`
 * and infrastructure/; only the contract lives here.
 */
export interface Detector {
  readonly id: DetectorId;
  /** Adapter/config version — part of finding detectorVersion and the cache key. */
  readonly version: string;
  /** Trusted Pi route/model identity used by cache and resume fingerprints. */
  readonly piReviewProvenance?: PiReviewProvenance;
  /** True = the detector also scans path-only items skipped by the read
   * pipeline (e.g. gitleaks inspects the worktree itself, so oversized
   * and binary files are still covered — spec scan-orchestration). */
  readonly scansSkipped?: boolean;
  /** Per-detector concurrency override (custom detectors carry their
   * configured limit; builtins resolve theirs from ScanConfig). */
  readonly concurrency?: number;
  /** True = the result depends on file names, not only on file text: the
   * detector receives every path of the group and the cache key carries
   * them. */
  readonly dependsOnPaths?: boolean;
  scan(input: DetectorInput): Promise<DetectorResult>;
  /** Present only on detectors that can scan many small files per call. */
  readonly batching?: DetectorBatching;
}
