import type { GateDto, ScanStatus, StreamCoverage } from "../../../api/types.js";
import { pluralize } from "../../format.js";
import { activeRetry, waitingNames } from "../gate-lanes.js";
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

const checkedTotal = (coverage: Readonly<Record<string, StreamCoverage>>): number =>
  Object.values(coverage).reduce((sum, entry) => sum + entry.checked, 0);

const errorTotal = (coverage: Readonly<Record<string, StreamCoverage>>): number =>
  Object.values(coverage).reduce((sum, entry) => sum + entry.errors, 0);

const toolCount = (coverage: Readonly<Record<string, StreamCoverage>>): number =>
  Object.keys(coverage).length;

const settledOf = (entry: StreamCoverage): number => entry.checked + entry.skipped + entry.errors;

const shortReason = (
  stream: string,
  entry: StreamCoverage | undefined,
  totalFiles: number,
): string | undefined => {
  if (entry === undefined) {
    return undefined;
  }
  const short = totalFiles - settledOf(entry);
  const unit = short === 1 ? "file" : "files";
  return short > 0 ? `${stream} never settled ${String(short)} ${unit}` : undefined;
};

/** First selected stream that never settled every file, if any.
 * The server pads coverage with zeros per stream, so a zeroed stream
 * on a completed scan means its files never settled — not success. */
const shortSettled = (input: RunOutcomeInput): string | undefined => {
  const names = input.selected ?? Object.keys(input.coverage);
  return names
    .map((stream) => shortReason(stream, input.coverage[stream], input.totalFiles))
    .find((reason) => reason !== undefined);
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

const skippedTotal = (coverage: Readonly<Record<string, StreamCoverage>>): number =>
  Object.values(coverage).reduce((sum, entry) => sum + entry.skipped, 0);

const skippedOutcome = (input: RunOutcomeInput): RunOutcome => {
  const skipped = skippedTotal(input.coverage);
  const reason = `${String(skipped)} ${skipped === 1 ? "file" : "files"} skipped`;
  return {
    kind: "skipped",
    glyph: "⊘",
    label: "Skipped",
    headline: `⊘ Skipped — ${reason}`,
    reason,
  };
};

const completedWithErrors = (input: RunOutcomeInput, errors: number): RunOutcome => {
  const reason =
    input.primaryError ?? `${String(errors)} tool ${errors === 1 ? "error" : "errors"}`;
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
    headline: `✓ Completed — ${pluralize(tools, "tool")} checked ${pluralize(input.totalFiles, "file")}`,
  };
};

const SKIPPED_GATE_STATES: ReadonlySet<GateDto["state"]> = new Set(["skipped", "awaiting-finish"]);

/** "pi skipped (4 files waiting)" when a gate lane holds a skipped stream. */
const skippedGateReason = (
  gates: Readonly<Record<string, GateDto>> | undefined,
): string | undefined => {
  if (gates === undefined) {
    return undefined;
  }
  const waiting = Object.keys(gates)
    .filter((stream) => SKIPPED_GATE_STATES.has(gates[stream]?.state ?? "running"))
    .sort((left, right) => left.localeCompare(right));
  if (waiting.length === 0) {
    return undefined;
  }
  const files = waiting.reduce((sum, stream) => sum + (gates[stream]?.pendingFiles ?? 0), 0);
  const noun = files === 1 ? "file" : "files";
  const count = files > 0 ? ` (${String(files)} ${noun} waiting)` : "";
  return `${waitingNames(waiting, gates)} skipped${count}`;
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

const skippedGateErrors = (gates: Readonly<Record<string, GateDto>> | undefined): number => {
  if (gates === undefined) {
    return 0;
  }
  return Object.values(gates).reduce((sum, gate) => sum + gate.errors, 0);
};

const gateOutcome = (input: RunOutcomeInput, errors: number): RunOutcome | undefined => {
  const skipped = skippedGateReason(input.gates);
  if (skipped === undefined) {
    return undefined;
  }
  if (errors > 0 || skippedGateErrors(input.gates) > 0) {
    return completedWithErrors({ ...input, primaryError: input.primaryError ?? skipped }, errors);
  }
  return skippedGateCompleted(skipped);
};

const shortOrErrorsOutcome = (
  input: RunOutcomeInput,
  checked: number,
  errors: number,
): RunOutcome | undefined => {
  const short = shortSettled(input);
  if (short !== undefined) {
    return completedWithErrors({ ...input, primaryError: input.primaryError ?? short }, errors);
  }
  if (errors > 0 && checked > 0) {
    return completedWithErrors(input, errors);
  }
  return undefined;
};

const zeroCheckedOutcome = (input: RunOutcomeInput, errors: number): RunOutcome =>
  errors > 0 ? nothingChecked(input) : skippedOutcome(input);

const settledOutcome = (input: RunOutcomeInput, checked: number, errors: number): RunOutcome => {
  const early = shortOrErrorsOutcome(input, checked, errors);
  if (early !== undefined) {
    return early;
  }
  if (checked === 0 && toolCount(input.coverage) > 0) {
    return zeroCheckedOutcome(input, errors);
  }
  return completedClean(input);
};

const completedOutcome = (input: RunOutcomeInput, checked: number, errors: number): RunOutcome =>
  gateOutcome(input, errors) ?? settledOutcome(input, checked, errors);

const STOPPED_DEADLINE = "stopped-deadline" as const;

const progressCounts = (input: RunOutcomeInput) => {
  const waiting = Math.max(
    0,
    ...Object.values(input.gates ?? {}).map((gate) => Math.max(0, gate.pendingFiles - gate.errors)),
  );
  const settled = Math.min(
    settledOverall(input.coverage, input.totalFiles),
    Math.max(0, input.totalFiles - waiting),
  );
  return { waiting, settled };
};

const stoppedOutcome = (input: RunOutcomeInput): RunOutcome => {
  const { waiting, settled } = progressCounts(input);
  const remaining = waiting > 0 ? ` · ${String(waiting)} unchecked` : "";
  const prefix =
    input.stopReason === "deadline" || input.status === STOPPED_DEADLINE
      ? "◷ Stopped at deadline"
      : "■ Stopped by you";
  return {
    kind: "stopped",
    glyph: input.status === STOPPED_DEADLINE ? "◷" : "■",
    label: "Stopped",
    headline: `${prefix} · ${String(settled)} of ${String(input.totalFiles)} settled${remaining}`,
  };
};

const interruptedOutcome = (): RunOutcome => ({
  kind: "failed",
  glyph: "✕",
  label: "Failed",
  headline: "✕ Run was interrupted — Resume available",
  reason: "the writer stopped without a terminal status",
});

const runningOutcome = (input: RunOutcomeInput): RunOutcome => {
  const { settled } = progressCounts(input);
  const retry = activeRetry(input.gates);
  const detail =
    retry === undefined
      ? `${String(settled)} of ${String(input.totalFiles)} settled`
      : `${retry[0]}: ${pluralize(retry[1].pendingFiles, "file")} remaining`;
  return {
    kind: "running",
    glyph: "●",
    label: "Running",
    headline: `● Running — ${detail}`,
  };
};

const crashedOutcome = (): RunOutcome => ({
  kind: "failed",
  glyph: "✕",
  label: "Failed",
  headline: "✕ Run crashed — Resume available",
});

/** One honest outcome for the scan header, the Tools panel and the
 * detail badge, project cards and history rows with coverage. */
export const resolveRunOutcome = (input: RunOutcomeInput): RunOutcome => {
  if (input.status === "running" || activeRetry(input.gates) !== undefined) {
    return input.interrupted === true ? interruptedOutcome() : runningOutcome(input);
  }
  if (input.status === "failed") {
    return crashedOutcome();
  }
  if (input.status === "stopped-manual" || input.status === STOPPED_DEADLINE) {
    return stoppedOutcome(input);
  }
  return completedOutcome(input, checkedTotal(input.coverage), errorTotal(input.coverage));
};
