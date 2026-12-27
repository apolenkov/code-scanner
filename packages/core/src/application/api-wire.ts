// Shared pure wire-contract shapes used by the UI API server and dashboard.

import type { DetectorId } from "../domain/finding/finding-kind.js";
import type {
  PiPathReason,
  PiPathStatus,
  PiSelectionReason,
  Verdict,
} from "../domain/verdict/verdict.js";
import type { StreamCoverage } from "./scan-result/scan-types.js";

/** Scan lifecycle status exposed by the UI API. */
export type ScanLifecycleStatus =
  "running" | "completed" | "stopped-manual" | "stopped-deadline" | "failed";

/** Why a scan stopped. */
export type ScanStopReason = "deadline" | "manual";

/** Finding counts per severity. */
export interface SeverityCounts {
  readonly high: number;
  readonly medium: number;
  readonly low: number;
}

/** Fields common to every scan summary in the UI API. */
export interface ApiScanSummaryBase {
  readonly outcome?: RunOutcome;
  readonly id: string;
  readonly targetDir: string;
  readonly repoName: string;
  readonly head?: string;
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly status: ScanLifecycleStatus;
  readonly stopReason?: ScanStopReason;
  /** True when the row says running but no live lease backs it. */
  readonly interrupted?: boolean;
  readonly streams: readonly DetectorId[];
  readonly progress: { readonly done: number; readonly total: number };
  /** Per-stream file coverage for the history badge. */
  readonly coverage?: Readonly<Record<string, StreamCoverage>>;
}

/** One file row in the UI API. */
export interface ApiFileRow {
  readonly path: string;
  readonly sha256: string;
  readonly verdict: Verdict;
  readonly skipReason?: string;
  readonly errorCode?: string;
  readonly streams: Readonly<Record<string, string>>;
  /** Per-tool evidence from run history and file results, including waiting and unknown. */
  readonly tools?: Readonly<Record<string, string>>;
  readonly piStatus?: PiPathStatus;
  readonly piReason?: PiPathReason;
  readonly piSelectionReason?: PiSelectionReason;
}

/** Fields common to stored scan requests in the UI API. */
export interface ScanRequestBase {
  readonly streams: readonly DetectorId[];
  readonly judge?: "jev" | "off";
  readonly deadlineAt?: string;
  readonly detectors?: readonly string[];
}

/** One stream's gate lane (server-computed). */
export interface GateDto {
  readonly state: "running" | "ok" | "errors" | "skipped" | "awaiting-finish" | "retrying";
  readonly errors: number;
  readonly pendingFiles: number;
  readonly pendingTool?: string;
  readonly activeTool?: string;
  readonly activeRetry?: boolean;
  readonly attempt?: number;
  readonly maxAttempts?: number;
  readonly lastError?: string;
}

/** Worktree drift of a stored scan vs the repo's current state. */
export interface DriftInfo {
  readonly headThen: string | null;
  readonly headNow: string | null;
  readonly filesAdded: number;
  readonly filesRemoved: number;
  readonly filesModified: number;
}

/** One phase in a live progress snapshot. */
export interface ProgressPhase {
  readonly name: string;
  readonly detail?: string;
}

/** Live progress payload — counters and phase only, never paths/excerpts. */
export interface ProgressDto {
  readonly outcome?: RunOutcome;
  /** Exact full-ledger path intersection; absent on older servers. */
  readonly checkedByAll?: number;
  readonly done: number;
  readonly total: number;
  readonly perStream: Readonly<Record<string, StreamCoverage>>;
  /** Epoch ms of the last change in the stream's counters. */
  readonly streamActivity?: Readonly<Record<string, number>>;
  readonly phase: ProgressPhase;
  readonly at: number;
  /** File-unit denominator for per-stream counters. */
  readonly files?: number;
  /** Per-stream gate lanes; live ticks may omit it. */
  readonly gates?: Readonly<Record<string, GateDto>>;
}

/** `GET /api/queue/:ticketId` ticket state. */
export type QueueTicket =
  | { readonly state: "queued"; readonly position: number }
  | { readonly state: "started"; readonly scanId: string }
  | { readonly state: "cancelled" }
  | {
      readonly state: "failed";
      readonly error: { readonly code: string; readonly message: string };
    };

export type RunOutcomeKind =
  | "waiting"
  | "unverified"
  | "completed"
  | "completed-with-errors"
  | "nothing-checked"
  | "skipped"
  | "stopped"
  | "failed"
  | "running";

export interface RunOutcomeInput {
  /** Distinct paths skipped by at least one selected stream. */
  readonly skippedFiles?: number;
  readonly legacySummary?: boolean;
  readonly status: ScanLifecycleStatus;
  readonly coverage: Readonly<Record<string, StreamCoverage>>;
  readonly totalFiles: number;
  readonly selected?: readonly string[];
  readonly stopReason?: "manual" | "deadline";
  readonly interrupted?: boolean;
  readonly primaryError?: string;
  /** Server gate lanes; a skipped lane keeps the scan from reading Completed. */
  readonly gates?: Readonly<Record<string, GateDto>>;
}

export interface RunOutcome {
  readonly kind: RunOutcomeKind;
  readonly glyph: string;
  readonly label: string;
  readonly headline: string;
  readonly reason?: string;
  readonly waiting?: boolean;
  readonly progress?: { readonly done: number; readonly total: number };
}
