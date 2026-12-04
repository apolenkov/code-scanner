import type { SkipReason } from "./file-item.js";

/** File verdict statuses (spec finding-model: "file verdict"). */
export const VERDICTS = ["flagged", "clean", "error", "skipped"] as const;

export type Verdict = (typeof VERDICTS)[number];

interface FileVerdictBase {
  /** Repo-relative POSIX path. */
  readonly path: string;
  /** Ids of findings attributed to the file (empty for clean/error/skipped). */
  readonly findingIds: readonly string[];
  /** Pi's state for this path; independent from the file-level verdict. */
  readonly piStatus?: PiPathStatus;
  /** Stable, quote-free explanation for the Pi state. */
  readonly piReason?: PiPathReason;
  /** Why this path was selected for Pi; absent when Pi was not selected. */
  readonly piSelectionReason?: PiSelectionReason;
}

/** Per-path Pi review state. A Pi error never implies a clean result. */
export const PI_PATH_STATUSES = [
  "checked",
  "not-selected",
  "error",
  "technical-skip",
] as const;
export type PiPathStatus = (typeof PI_PATH_STATUSES)[number];

export const PI_SELECTION_REASONS = [
  "full-mode",
  "agw-oss-finding",
  "laya-threshold",
  "first-phase-uncertain",
] as const;
export type PiSelectionReason = (typeof PI_SELECTION_REASONS)[number];

/** Safe reason codes exposed in reports and APIs; never detector prose.
 * Selection reasons come first, spread from their own list: no drift. */
export const PI_PATH_REASONS = [
  ...PI_SELECTION_REASONS,
  "pi-not-selected",
  "pi-file-cap",
  "pi-disabled",
  "file-excluded",
  "detector-skip",
  "scan-stopped",
  "pi-error",
  "invalid-review-set",
] as const;
export type PiPathReason = (typeof PI_PATH_REASONS)[number];

export const isPiPathStatus = (value: unknown): value is PiPathStatus =>
  typeof value === "string" &&
  (PI_PATH_STATUSES as readonly string[]).includes(value);

export const isPiPathReason = (value: unknown): value is PiPathReason =>
  typeof value === "string" &&
  (PI_PATH_REASONS as readonly string[]).includes(value);

/** The file has findings. */
export interface FlaggedFileVerdict extends FileVerdictBase {
  readonly verdict: "flagged";
}

/**
 * The file was checked and is clean. `clean` means only detectors that
 * actually ran — a failed or disabled stream does not grant "proven
 * clean" (per-stream coverage in summary, spec finding-model).
 */
export interface CleanFileVerdict extends FileVerdictBase {
  readonly verdict: "clean";
}

/** File scan ended in an error — `code` mirrors the DetectorError. */
export interface ErrorFileVerdict extends FileVerdictBase {
  readonly verdict: "error";
  readonly code: string;
}

/** The file was excluded before scanning for a SkipReason. */
export interface SkippedFileVerdict extends FileVerdictBase {
  readonly verdict: "skipped";
  readonly reason: SkipReason;
}

/** Per-file run outcome: exactly one variant per file. */
export type FileVerdict =
  FlaggedFileVerdict | CleanFileVerdict | ErrorFileVerdict | SkippedFileVerdict;
