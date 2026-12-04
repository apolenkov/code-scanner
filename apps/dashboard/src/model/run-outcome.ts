import type { GateDto, ScanStatus, StreamCoverage } from "../api/types.js";
import { settledOverall } from "./run-progress.js";

/** Honest scan outcome from the scan status plus per-stream counters.
 * One source of truth for the detail header, the Tools panel and the
 * history list (which uses it whenever `ApiScanSummary.coverage` exists). */

export type RunOutcomeKind =
  | "completed"
  | "completed-with-errors"
  | "nothing-checked"
  | "skipped"
  | "stopped"
  | "failed"
  | "running";

interface RunOutcomeInput {
  readonly status: ScanStatus;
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
}

const checkedTotal = (
  coverage: Readonly<Record<string, StreamCoverage>>,
): number =>
  Object.values(coverage).reduce((sum, entry) => sum + entry.checked, 0);

const errorTotal = (
  coverage: Readonly<Record<string, StreamCoverage>>,
): number =>
  Object.values(coverage).reduce((sum, entry) => sum + entry.errors, 0);

const toolCount = (
  coverage: Readonly<Record<string, StreamCoverage>>,
): number => Object.keys(coverage).length;

const settledOf = (entry: StreamCoverage): number =>
  entry.checked + entry.skipped + entry.errors;

/** First selected stream that never settled every file, if any.
 * The server pads coverage with zeros per stream, so a zeroed stream
 * on a completed scan means its files never settled — not success. */
const shortSettled = (input: RunOutcomeInput): string | undefined => {
  const names = input.selected ?? Object.keys(input.coverage);
  for (const stream of names) {
    const entry = input.coverage[stream];
    if (entry === undefined) {
      continue;
    }
    const short = input.totalFiles - settledOf(entry);
    if (short > 0) {
      return `${stream} never settled ${short} ${short === 1 ? "file" : "files"}`;
    }
  }
  return undefined;
};

const nothingChecked = (input: RunOutcomeInput): RunOutcome => {
  const reason = input.primaryError ?? "no tool checked a file";
  return {
    kind: "nothing-checked",
    glyph: "✕",
    label: "Nothing was checked",
    headline: `✕ Nothing was checked — ${reason}`,
    reason,
  };
};

const skippedTotal = (
  coverage: Readonly<Record<string, StreamCoverage>>,
): number =>
  Object.values(coverage).reduce((sum, entry) => sum + entry.skipped, 0);

const skippedOutcome = (input: RunOutcomeInput): RunOutcome => {
  const skipped = skippedTotal(input.coverage);
  const reason = `${skipped} ${skipped === 1 ? "file" : "files"} skipped`;
  return {
    kind: "skipped",
    glyph: "⊘",
    label: "Skipped",
    headline: `⊘ Skipped — ${reason}`,
    reason,
  };
};

const completedWithErrors = (
  input: RunOutcomeInput,
  errors: number,
): RunOutcome => {
  const reason =
    input.primaryError ?? `${errors} tool ${errors === 1 ? "error" : "errors"}`;
  return {
    kind: "completed-with-errors",
    glyph: "▲",
    label: "Completed with errors",
    headline: `▲ Completed with errors — ${reason}`,
    reason,
  };
};

const completedClean = (input: RunOutcomeInput): RunOutcome => {
  const tools = toolCount(input.coverage);
  if (tools === 0) {
    return {
      kind: "completed",
      glyph: "✓",
      label: "Completed",
      headline: "✓ Completed",
    };
  }
  return {
    kind: "completed",
    glyph: "✓",
    label: "Completed",
    headline: `✓ Completed — ${tools} ${tools === 1 ? "tool" : "tools"} checked ${input.totalFiles} files`,
  };
};

const SKIPPED_GATE_STATES: ReadonlySet<GateDto["state"]> = new Set([
  "skipped",
  "awaiting-finish",
]);

/** "pi skipped (4 files waiting)" when a gate lane holds a skipped stream. */
const skippedGateReason = (
  gates: Readonly<Record<string, GateDto>> | undefined,
): string | undefined => {
  if (gates === undefined) {
    return undefined;
  }
  const waiting = Object.keys(gates)
    .filter((stream) =>
      SKIPPED_GATE_STATES.has(gates[stream]?.state ?? "running"),
    )
    .sort((left, right) => left.localeCompare(right));
  if (waiting.length === 0) {
    return undefined;
  }
  const files = waiting.reduce(
    (sum, stream) => sum + (gates[stream]?.pendingFiles ?? 0),
    0,
  );
  const noun = files === 1 ? "file" : "files";
  return `${waiting.join(", ")} skipped (${files} ${noun} waiting)`;
};

/** Clean skipped scan: no tool errored, a gate lane still waits. */
const skippedGateCompleted = (reason: string): RunOutcome => {
  const short = reason.replace(/ \(\d+ files? waiting\)$/, "");
  return {
    kind: "skipped",
    glyph: "⊘",
    label: `Completed — ${short}`,
    headline: `⊘ Completed — ${reason}`,
    reason,
  };
};

const skippedGateErrors = (
  gates: Readonly<Record<string, GateDto>> | undefined,
): number => {
  if (gates === undefined) {
    return 0;
  }
  return Object.values(gates).reduce((sum, gate) => sum + gate.errors, 0);
};

const completedOutcome = (
  input: RunOutcomeInput,
  checked: number,
  errors: number,
): RunOutcome => {
  const skipped = skippedGateReason(input.gates);
  if (skipped !== undefined) {
    if (errors > 0 || skippedGateErrors(input.gates) > 0) {
      return completedWithErrors(
        { ...input, primaryError: input.primaryError ?? skipped },
        errors,
      );
    }
    return skippedGateCompleted(skipped);
  }
  const short = shortSettled(input);
  if (short !== undefined) {
    return completedWithErrors(
      { ...input, primaryError: input.primaryError ?? short },
      errors,
    );
  }
  if (errors > 0 && checked > 0) {
    return completedWithErrors(input, errors);
  }
  if (checked === 0 && toolCount(input.coverage) > 0) {
    return errors > 0 ? nothingChecked(input) : skippedOutcome(input);
  }
  return completedClean(input);
};

const STOPPED_DEADLINE = "stopped-deadline" as const;

const stoppedOutcome = (input: RunOutcomeInput): RunOutcome => {
  const settled = settledOverall(input.coverage, input.totalFiles);
  const prefix =
    input.stopReason === "deadline" || input.status === STOPPED_DEADLINE
      ? "◷ Stopped at deadline"
      : "■ Stopped by you";
  return {
    kind: "stopped",
    glyph: input.status === STOPPED_DEADLINE ? "◷" : "■",
    label: "Stopped",
    headline: `${prefix} · ${settled} of ${input.totalFiles} settled`,
  };
};

/** One honest outcome for the scan header, the Tools panel and the
 * detail badge. History rows keep the raw status badge (no coverage). */
export const resolveRunOutcome = (input: RunOutcomeInput): RunOutcome => {
  if (input.interrupted === true && input.status === "running") {
    return {
      kind: "failed",
      glyph: "✕",
      label: "Failed",
      headline: "✕ Run was interrupted — Resume available",
      reason: "the writer stopped without a terminal status",
    };
  }
  if (input.status === "running") {
    const settled = settledOverall(input.coverage, input.totalFiles);
    return {
      kind: "running",
      glyph: "●",
      label: "Running",
      headline: `● Running — ${settled} of ${input.totalFiles} settled`,
    };
  }
  if (input.status === "failed") {
    return {
      kind: "failed",
      glyph: "✕",
      label: "Failed",
      headline: "✕ Run crashed — Resume available",
    };
  }
  if (input.status === "stopped-manual" || input.status === STOPPED_DEADLINE) {
    return stoppedOutcome(input);
  }
  return completedOutcome(
    input,
    checkedTotal(input.coverage),
    errorTotal(input.coverage),
  );
};
