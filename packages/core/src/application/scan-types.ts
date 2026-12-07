import type { FileRef, SkipReason } from "../domain/file-item.js";
import type {
  Finding,
  PiFindingReview,
  PiReviewProvenance,
} from "../domain/finding.js";
import type { DetectorId, OssTool } from "../domain/finding-kind.js";
import type {
  FileVerdict,
  PiPathReason,
  PiPathStatus,
} from "../domain/verdict.js";
import type { CacheStore } from "./cache.port.js";
import type {
  Detector,
  PiSelectionReason,
  ScanDiagnostic,
  StoredDetectorResult,
  TokenUsage,
} from "./detector.port.js";
import type { DiscoveredEntry, FileDiscovery } from "./discovery.port.js";
import type { FileSource } from "./file-source.port.js";
import type { MaskEdge } from "./masking.service.js";
import type { PiGate, PiGateDecisionStore } from "./pi-gate.port.js";
import type { Semaphore } from "./semaphore.js";

/** Public run types + internal pipeline-phase types
 * (spec scan-orchestration). Kept separate so the orchestrator and the
 * pipeline do not pull each other cyclically. */

export interface ScanConcurrency {
  /** Concurrent file reads/decodings. */
  readonly files: number;
  /** Concurrent AGW HTTP calls (default 8). */
  readonly agw: number;
  /** Concurrent pi processes (default 4). */
  readonly pi: number;
  /** Outer limit of the oss stream ≈ the worker-pool size. */
  readonly oss: number;
}

export interface ScanConfig {
  readonly targetDir: string;
  /** Enabled streams; each must have a detector in deps. */
  readonly streams: readonly DetectorId[];
  /** OSS tool subset for the `oss` stream (dashboard sub-checkboxes:
   * gitleaks and/or fio). Absent = the full {@link OSS_TOOLS} set —
   * the historical default. It selects the stream key inside resume
   * keys: full → `oss`, a subset → `oss:<tool>`. */
  readonly ossTools?: readonly OssTool[];
  readonly maxFileBytes: number;
  readonly concurrency: ScanConcurrency;
  readonly reveal: boolean;
  /** Visible characters at each excerpt edge; absent means the default (2).
   * Already part of {@link configHash} when it is not the default. */
  readonly maskEdge?: MaskEdge;
  /** false = --no-cache / cache.enabled:false. The orchestrator
   * substitutes the null store itself — the composer never wires the
   * reveal↔cache invariant (it cannot be mis-wired). */
  readonly cacheEnabled: boolean;
  /** Hash of the stream configuration — a cache-key component. MUST
   * cover every stream-affecting knob (domains, markers, roster,
   * chunking, models): a partial hash silently replays stale findings. */
  readonly configHash: string;
  /** File-count cap for the pi stream (by sorted canonical paths). */
  readonly piMaxFiles?: number;
  /** Classifier gate in front of Pi (spec pi-classifier-gate). Absent
   * means no gate: every eligible group goes to Pi. */
  readonly piGate?: PiGateConfig;
}

/** Selection half of the gate settings: only what the Pi selection needs.
 * The endpoint, model and timeout belong to the adapter the composition
 * root builds (@codescan/detectors), and all of them — endpoint
 * included — enter the resume fingerprint (spec pi-classifier-gate). */
export interface PiGateConfig {
  /** Files with a score below this threshold are not sent to Pi. */
  readonly threshold: number;
  /** Deployment identity — every present field enters the gate-decision
   * cache key. Optional because the adapter owns the wire values; the
   * composition root passes the resolved set verbatim. */
  readonly url?: string;
  readonly model?: string;
  readonly timeoutMs?: number;
  readonly modelRevision?: string;
  readonly routeFingerprint?: string;
}

/** Run phases reported through {@link ScanDeps.onProgress}. */
export type ScanPhase = "discover" | "read" | "scan" | "fuse" | "done";

/** Live progress snapshot (spec dashboard-history: "live progress and
 * stop"). The unit of work is the dedupe group: `total` is 0 until the
 * scan phase (groups are known only after read/dedupe). */
export interface ScanProgress {
  /** Groups with a checked result for every enabled stream. */
  readonly done: number;
  /** Groups of this run (content groups + path-only pseudo-groups). */
  readonly total: number;
  /** Groups still needing work: undispatched groups plus any group with
   * a skipped or errored stream. */
  readonly pending: number;
  /** Running per-stream coverage in file units — a completed group
   * contributes `group.paths.length` to each tally, so this equals
   * `ScanOutcome.coverage` once the run is done. */
  readonly perStream: Readonly<Record<DetectorId, StreamCoverage>>;
  readonly phase: ScanPhase;
  /** Files the per-stream counters count against (sum of group paths +
   * read-phase skips). Absent on snapshots written before the field
   * existed — clients fall back to group `total`. */
  readonly files?: number;
}

/** Incremental-persistence event (spec dashboard-history: "resume" —
 * "results are written to history incrementally, per completed group").
 * Emitted for every group that produced a fresh outcome this run — a
 * stream newly checked, skipped or errored — so its verdict row can
 * match `ScanOutcome.files`. Only a fully resumed group (every stream
 * already persisted, no new resumeKey) has nothing to add and emits
 * nothing; a group never dispatched after a stop emits nothing either. */
export interface GroupCompleted {
  /** Content hash of the dedupe group ("" for path-only pseudo-groups). */
  readonly sha256: string;
  readonly paths: readonly string[];
  /** Pre-fusion findings of the group, re-attributed to `paths`; a
   * finding's `detectors[0]` tells which stream produced it. */
  readonly scan: GroupScan;
  /** `resumeKey`s of the streams that reached `checked` in this run —
   * persist findings per key and feed the keys back through
   * `ScanDeps.resume.completed`. Streams that ended `skipped`/`error`
   * are not final and are re-run on resume — the list is empty for an
   * all-skipped/all-errored group; a stream resumed from history is
   * never listed (never overwrite history with its empty result). */
  readonly resumeKeys: readonly string[];
}

/** How the run ended: `completed` — dispatch reached the end of its queue;
 * `stopped-*` — dispatch halted (manual AbortSignal or deadline). Any
 * group with a skipped or errored stream remains pending in progress. */
export type ScanStatus = "completed" | "stopped-manual" | "stopped-deadline";

/** Stop deadline for night windows (spec dashboard-history). */
export interface ScanDeadline {
  /** Epoch ms on the `ScanDeps.now` clock; at or past it no new group is
   * dispatched. */
  readonly at: number;
  /** How long in-flight detectors may keep running past `at` before
   * their AbortSignal fires. Needs `ScanDeps.setTimer`; without a timer
   * the deadline is polled at dispatch points and in-flight detectors
   * are aborted as soon as it is detected. */
  readonly graceMs: number;
}

/** Resume input: the stored per-stream results an earlier run of the
 * same scan persisted, keyed by content `resumeKey` (`<sha>|<streamKey>`).
 * Path-only keys have no content fence and are deliberately rechecked.
 * Presence alone is the resume signal —
 * `findings: []` is checked-and-clean evidence — and the stored
 * findings re-enter the run's report and history writes. A skipped or
 * cancelled stream never produces an entry (it is re-run on resume). */
export interface ScanResume {
  readonly completed: ReadonlyMap<string, StoredDetectorResult>;
}

export interface ScanDeps {
  readonly detectors: readonly Detector[];
  readonly discovery: FileDiscovery;
  readonly fileSource: FileSource;
  /** Base store — the orchestrator substitutes createNullCacheStore
   * when config.reveal or !config.cacheEnabled, so the reveal↔cache
   * security contract is enforced inside runScan, not by convention. */
  readonly cache: CacheStore;
  /** Classifier gate adapter; present only when the run configured one.
   * Without it no group is filtered (spec pi-classifier-gate). */
  readonly piGate?: PiGate;
  /** Gate-decision store — a namespace of its own, never the findings
   * cache. The orchestrator substitutes the null store under
   * reveal/`--no-cache`, same as {@link cache}. */
  readonly piGateDecisions?: PiGateDecisionStore;
  /** The gate's resolved state for this run (spec pi-classifier-gate
   * "autodetection") — reported verbatim unless the circuit breaker
   * flips it to `pi-gate-disabled` mid-run. */
  readonly piGateStatus?: PiGateStatus;
  readonly now: () => number;
  /** Injected monotonic clock for measured scan timings, in milliseconds. */
  readonly monotonicNow: () => number;
  /** Manual stop: aborting it halts dispatch and reaches every
   * in-flight detector.scan at once. */
  readonly signal?: AbortSignal;
  /** Dashboard gate control: streams the run must not (re)start. The
   * predicate is consulted live on every group, so a skip lands without
   * restarting the run; in-flight calls observe `signalFor`. Absent
   * means no stream is skipped. */
  readonly streamSkip?: StreamSkipControl;
  /** Dashboard gate control: post-pass retry of errored streams. After
   * the main pass, groups where a non-skipped stream ended `error` are
   * re-run for that stream only, up to `maxAttempts` rounds with a
   * backoff pause between rounds. Absent (or 0) means no retry. */
  readonly streamRetry?: StreamRetryControl;
  /** Called at every phase change and after every completed group. */
  readonly onProgress?: (progress: ScanProgress) => void;
  /** Immutable tracked-file manifest, emitted before reads and detector dispatch. */
  readonly onDiscoveredEntries?: (entries: readonly DiscoveredEntry[]) => void;
  /** Content hashes by repo-relative path, emitted after reads and before dispatch. */
  readonly onReadPhaseHashes?: (
    entries: readonly { readonly path: string; readonly sha256: string }[],
  ) => void;
  /** Incremental persistence hook (history writer). */
  readonly onGroupCompleted?: (group: GroupCompleted) => void;
  /** Read-phase persistence hook: the verdicts of files rejected before
   * they could form a dedupe group (symlink/submodule/untracked/missing)
   * or failed to read (file-stat-failed/file-read-failed), emitted once
   * right after readEntries — possibly empty. They never reach
   * onGroupCompleted and carry no resume keys (a resume re-derives them
   * by reading again), but ScanOutcome.files lists them, so a history
   * writer needs this event to keep its files rows complete. */
  readonly onReadPhaseVerdicts?: (files: readonly FileVerdict[]) => void;
  readonly deadline?: ScanDeadline;
  readonly resume?: ScanResume;
  /** Timer port for the deadline and its grace period; returns a cancel
   * function. Injected so the application layer never touches
   * setTimeout. */
  readonly setTimer?: (fn: () => void, ms: number) => () => void;
}

export interface StreamCoverage {
  /** Files where the stream produced a result (scan or cache-hit). */
  readonly checked: number;
  /** Files the stream never reached (pre-detection skip, cap). */
  readonly skipped: number;
  /** Files where the stream returned status:"error". */
  readonly errors: number;
}

/** Live per-stream skip state behind `ScanDeps.streamSkip`. The
 * predicate (not a snapshot) is consulted on every group so a skip
 * issued mid-run takes effect without restarting dispatch. */
export interface StreamSkipControl {
  readonly isSkipped: (id: DetectorId) => boolean;
  readonly signalFor?: (id: DetectorId) => AbortSignal | undefined;
}

/** One retry round notification (1-based `attempt`). */
export interface StreamRetryAttempt {
  readonly stream: DetectorId;
  readonly attempt: number;
  readonly maxAttempts: number;
}

/** Post-pass retry control behind `ScanDeps.streamRetry`. */
export interface StreamRetryControl {
  /** Retry rounds after the main pass (`0` disables). */
  readonly maxAttempts: number;
  /** Observed once per stream per round, before its groups re-run. */
  readonly onRetryAttempt?: (attempt: StreamRetryAttempt) => void;
}

/** File-level diagnostics aggregated across streams. */
export interface FileDiagnostic extends ScanDiagnostic {
  readonly path: string;
  readonly detector: DetectorId;
}

export interface ScanUsage {
  readonly piTokens: { readonly input: number; readonly output: number };
  /** Files (unique SHA-256 groups) that invoked Pi. */
  readonly piCalls: number;
  /** Pi invocations including retries; `piTokens` sums all of them. */
  readonly piAttempts: number;
}

/** Why the classifier gate is in its state (spec pi-classifier-gate
 * "autodetection"). A closed set — summaries and the dashboard key off
 * these codes. `pi-gate-disabled` is the run-time circuit breaker: three
 * consecutive gate failures switch the gate off for the rest of the run. */
export type PiGateStatusReason =
  | "enabled"
  | "no-address"
  | "opt-out"
  | "no-pi"
  | "unpinned"
  | "invalid-url"
  | "probe-failed"
  | "pin-mismatch"
  | "pi-gate-disabled";

/** The gate's state for a run — resolved once, reported verbatim. */
export interface PiGateStatus {
  readonly enabled: boolean;
  readonly reason: PiGateStatusReason;
  readonly model?: string;
  /** Attested pin (or the served run for an unpinned explicit gate). */
  readonly revision?: string;
  readonly threshold?: number;
}

/** Gate-call token accounting — kept out of `ScanUsage.piTokens`, which
 * stays Pi-only (spec pi-classifier-gate). */
export interface PiGateUsage {
  readonly calls: number;
  readonly input: number;
  readonly output: number;
}

/** The persisted gate block — resolved status plus live-call
 * accounting. `usage` is absent when the gate never ran (resolved
 * disabled, no Pi stream, a dead probe). */
export interface PiGateSummary {
  readonly status: PiGateStatus;
  readonly usage?: PiGateUsage;
}

/** Aggregate Pi review coverage for a run. Path counts are per repo path;
 * `calls` counts unique SHA-256 groups that invoked Pi. */
export interface PiCoverageCounts {
  readonly eligible: number;
  readonly selected: number;
  readonly checked: number;
  readonly notSelected: number;
  readonly errors: number;
  readonly technicalSkipped: number;
  readonly calls: number;
}

/** New scans always write `full`. The `triage` variant (with its threshold)
 * exists only to read summaries stored before ADR 0009 removed the mode. */
export type PiCoverageSummary = PiCoverageCounts &
  (
    | { readonly mode: "full" }
    | { readonly mode: "triage"; readonly threshold: number }
  );

/** Stable portable/backend Pi fields shared by the viewer and reports. */
export interface PiReportData {
  readonly piCoverage: PiCoverageSummary;
  /** Null only when Pi was disabled; unknown runtime revision stays explicit. */
  readonly piProvenance: PiReviewProvenance | null;
}

export interface ScanOutcome {
  /** Fused findings of the groups completed in this run. */
  readonly findings: readonly Finding[];
  /** Verdicts of completed groups + read-phase skipped files; groups
   * left unprocessed by a stop are absent (never reported clean). */
  readonly files: readonly FileVerdict[];
  readonly coverage: Readonly<Record<DetectorId, StreamCoverage>>;
  readonly diagnostics: readonly FileDiagnostic[];
  readonly usage: ScanUsage;
  /** Present on the C8 two-phase scan/report path. */
  readonly piCoverage?: PiCoverageSummary;
  /** Present even when Pi produced no findings, if the stream was enabled. */
  readonly piProvenance?: PiReviewProvenance | null;
  /** The gate's state for this run — verbatim from the composition
   * root's resolution, or `pi-gate-disabled` when the circuit breaker
   * tripped mid-run (spec pi-classifier-gate). */
  readonly piGateStatus?: PiGateStatus;
  /** Gate-call token accounting — kept out of `usage.piTokens`, which
   * stays Pi-only. Present when the gate ran this run. */
  readonly piGateUsage?: PiGateUsage;
  readonly durationMs: number;
  readonly timings: ScanTimings;
  readonly status: ScanStatus;
  /** Final snapshot (phase `done`): pending includes technical skips/errors. */
  readonly progress: ScanProgress;
}

/** Monotonic wall and detector-call timings. `totalWallMs` spans run start
 * through final outcome assembly. Detector values sum actual `Detector.scan`
 * durations (including errors); cache hits, resumed results, and skips add
 * zero. Parallel calls can make either detector sum exceed totalWallMs. */
export interface ScanTimings {
  readonly totalWallMs: number;
  readonly piCallMs: number;
}

/** Dedupe group: canonical FileRef plus each first-pass path's metadata
 * (never decoded text), so all shared paths can be re-read and SHA-checked
 * before dispatch. `skippedReason` marks a path-only
 * pseudo-group (oversized/binary/undecodable file): no content was
 * read, so sha256 is empty — only detectors with `scansSkipped` see it,
 * and it bypasses the content-hash cache entirely. */
export interface DedupeGroup {
  readonly canonical: FileRef;
  readonly members: readonly FileRef[];
  readonly paths: readonly string[];
  readonly skippedReason?: SkipReason;
}

export type StreamStatus = "checked" | "skipped" | "error";

export interface GroupScan {
  readonly group: DedupeGroup;
  readonly findings: readonly Finding[];
  /** First error code across streams (for verdict:"error"). */
  readonly errorCode: string | undefined;
  readonly diagnostics: readonly FileDiagnostic[];
  /** Token usage per detector — only `pi` aggregates into
   * {@link ScanOutcome.usage}; other streams report theirs elsewhere. */
  readonly usageByDetector: ReadonlyMap<DetectorId, TokenUsage>;
  /** Accumulated measured Detector.scan durations for this group. */
  readonly detectorCallMs?: ReadonlyMap<DetectorId, number>;
  readonly piCalled: boolean;
  /** Complete quote-free Pi source reviews attached by source finding ID. */
  readonly piReviews?: readonly PiFindingReview[];
  readonly piReviewProvenance?: PiReviewProvenance;
  /** Pi state/selection are distinct from file-level verdict and coverage. */
  readonly piStatus?: PiPathStatus;
  readonly piReason?: PiPathReason;
  readonly piSelectionReason?: PiSelectionReason;
  readonly perStream: ReadonlyMap<DetectorId, StreamStatus>;
}

/** Semaphores are built per run and passed as a parameter — no module
 * state (concurrent runScan calls do not share limits). */
export type SemMap = ReadonlyMap<DetectorId, Semaphore>;
