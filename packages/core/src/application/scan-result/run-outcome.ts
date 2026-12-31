import type { GateDto, RunOutcome, RunOutcomeInput } from "../api-wire.js";
import { progressCounts } from "./run-progress.js";
import type { StreamCoverage } from "./scan-types.js";
export {
  activeCoverage,
  settledCoverage,
  settledForStream,
  settledOverall,
} from "./run-progress.js";

const count = new Intl.NumberFormat("en-GB");
const pluralize = (n: number, noun: string) => `${count.format(n)} ${noun}${n === 1 ? "" : "s"}`;
export const activeRetry = (
  gates: Readonly<Record<string, GateDto>> | undefined,
): [string, GateDto] | undefined =>
  Object.entries(gates ?? {}).find(([, gate]) => gate.activeRetry === true);
export const waitingNames = (
  waiting: readonly string[],
  gates: Readonly<Record<string, GateDto>>,
): string => waiting.map((stream) => gates[stream]?.pendingTool ?? stream).join(", ");

/** Honest scan outcome from the scan status plus per-stream counters.
 * One source of truth for the detail header, the Tools panel and the
 * history list (which uses it whenever `ApiScanSummary.coverage` exists). */

const checkedTotal = (coverage: Readonly<Record<string, StreamCoverage>>): number =>
  Object.values(coverage).reduce((sum, entry) => sum + entry.checked, 0);

const errorTotal = (coverage: Readonly<Record<string, StreamCoverage>>): number =>
  Object.values(coverage).reduce((sum, entry) => sum + entry.errors, 0);

const settledOf = (entry: StreamCoverage): number => entry.checked + entry.skipped + entry.errors;

const shortReason = (
  stream: string,
  entry: StreamCoverage | undefined,
  totalFiles: number,
): string | undefined => {
  if (entry === undefined) return totalFiles > 0 ? `${stream} coverage missing` : undefined;
  const short = totalFiles - settledOf(entry);
  const unit = short === 1 ? "file" : "files";
  return short > 0 ? `${stream} never settled ${String(short)} ${unit}` : undefined;
};

/** First selected stream that never settled every file, if any.
 * The server pads coverage with zeros per stream, so a zeroed stream
 * on a completed scan means its files never settled — not success. */
const shortSettled = (input: RunOutcomeInput): string | undefined => {
  const names = input.selected ?? Object.keys(input.coverage);
  // Preserve unknown legacy counts; current partial coverage must include each chosen stream.
  const current = input.legacySummary !== true && Object.keys(input.coverage).length > 0;
  return names
    .filter((stream) => current || input.coverage[stream] !== undefined)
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

// Older callers have per-stream totals only. Without the paths the largest
// single counter is the lower bound, since the streams can overlap.
const skippedPaths = (input: RunOutcomeInput): number =>
  Object.values(input.coverage).reduce(
    (largest, entry) => Math.max(largest, entry.skipped),
    input.skippedFiles ?? 0,
  );

const skippedOutcome = (skipped: number, total?: number): RunOutcome => {
  const label = total === undefined ? "Skipped" : "Completed";
  const amount = total === undefined ? String(skipped) : `${String(skipped)} of ${String(total)}`;
  const reason = `${amount} ${(total ?? skipped) === 1 ? "file" : "files"} skipped`;
  return {
    kind: "skipped",
    glyph: "⊘",
    label,
    headline: `⊘ ${label} — ${reason}`,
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
  if (input.legacySummary === true)
    return {
      kind: "unverified",
      glyph: "?",
      label: "Completed · coverage unknown",
      headline: "? Completed · coverage unknown",
    };
  const tools = Object.keys(input.coverage).length;
  const detail =
    tools === 0
      ? ""
      : ` — ${pluralize(tools, "tool")} checked ${pluralize(input.totalFiles, "file")}`;
  return { kind: "completed", glyph: "✓", label: "Completed", headline: `✓ Completed${detail}` };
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
    waiting: true,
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

const pendingOutcome = (input: RunOutcomeInput): RunOutcome | undefined => {
  const pending = Object.entries(input.gates ?? {}).filter(
    ([, gate]) => gate.pendingFiles > gate.errors,
  );
  if (pending.length === 0) return undefined;
  const reason = pending
    .map(
      ([stream, gate]) =>
        `${stream}: ${pluralize(gate.pendingFiles - gate.errors, "file")} waiting`,
    )
    .join(", ");
  return {
    kind: "waiting",
    waiting: true,
    glyph: "⊘",
    label: reason,
    headline: `⊘ ${reason}`,
    reason,
  };
};

const gateOutcome = (input: RunOutcomeInput, errors: number): RunOutcome | undefined => {
  const skipped = skippedGateReason(input.gates);
  if (skipped === undefined) {
    return pendingOutcome(input);
  }
  if (errors > 0 || skippedGateErrors(input.gates) > 0) {
    return {
      ...completedWithErrors({ ...input, primaryError: input.primaryError ?? skipped }, errors),
      waiting: true,
    };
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

const noChecks = (input: RunOutcomeInput, checked: number): boolean =>
  input.totalFiles === 0 || (checked === 0 && Object.keys(input.coverage).length > 0);

const settledOutcome = (input: RunOutcomeInput, checked: number, errors: number): RunOutcome => {
  const early = shortOrErrorsOutcome(input, checked, errors);
  if (early !== undefined) return early;
  if (noChecks(input, checked)) {
    return errors > 0 ? nothingChecked(input) : skippedOutcome(input.totalFiles);
  }
  const skipped = skippedPaths(input);
  return skipped > 0 ? skippedOutcome(skipped, input.totalFiles) : completedClean(input);
};

const completedOutcome = (input: RunOutcomeInput, checked: number, errors: number): RunOutcome =>
  gateOutcome(input, errors) ?? settledOutcome(input, checked, errors);

const STOPPED_DEADLINE = "stopped-deadline" as const;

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
  if (retry === undefined && input.totalFiles === 0)
    return { kind: "running", glyph: "●", label: "Running", headline: "● Running" };
  const detail =
    retry === undefined
      ? `${String(settled)} of ${String(input.totalFiles)} settled`
      : (retry[1].activeTool ??
        retry[1].pendingTool ??
        `${retry[0]}: ${pluralize(retry[1].pendingFiles, "file")} remaining`);
  return {
    kind: "running",
    ...(retry === undefined ? { progress: { done: settled, total: input.totalFiles } } : {}),
    glyph: "●",
    label: retry === undefined ? "Running" : `Running — ${detail}`,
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
