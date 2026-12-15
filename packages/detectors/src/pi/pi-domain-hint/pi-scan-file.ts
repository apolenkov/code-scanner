// One file through pi (spec detector-pi-agent-windows): the empty/oversize checks,
// then either a single invocation or — for a file whose token estimate
// exceeds the window target — one invocation per line-aligned window
// (windows for files over the context). Windows run in order inside the
// orchestrator's one `scan()` call, so `--pi-concurrency` still bounds the
// number of pi processes; the first failed window fails the whole file
// (fail-closed) and the remaining windows are not called.

import type {
  DetectorInput,
  DetectorResult,
  RawFindingInput,
  ScanDiagnostic,
  TokenUsage,
} from "@codescan/core";

import { buildPiSkillInvocation } from "../pi-detector/skill-invocation.js";
import type { PiMessageContext } from "./pi-message.js";
import { runPiVerdictAttempts } from "./pi-verdict-attempts.js";
import { EMPTY_FILE_RESULT, fileTooLargeResult, verdictResult } from "./pi-verdict-result.js";
import { type PiWindow, splitIntoWindows, windowedDiagnostic } from "./pi-windows.js";

interface PiScanFileOptions {
  readonly version: string;
  readonly maxFileBytes: number;
  /** Token estimate above which the file is scanned in windows. */
  readonly windowTokens: number;
}

interface ScanTarget {
  readonly input: DetectorInput;
  readonly context: PiMessageContext;
  readonly version: string;
}

const cancelledResult: DetectorResult = {
  status: "skipped",
  reason: "pi-scan-aborted",
};

/** The stopped result plus the tokens already spent, when there are any. */
const cancelledWith = (usage: TokenUsage | undefined): DetectorResult =>
  usage === undefined ? cancelledResult : { ...cancelledResult, usage };

const hasBeenCancelled = (input: DetectorInput): boolean => input.signal.aborted;

/** One window (or the whole file when it fits): the invocation numbers lines
 * from the window's first line, and the verdict is verified against the
 * whole file, so `line` is absolute without rebasing. */
const scanWindow = async (target: ScanTarget, window: PiWindow): Promise<DetectorResult> => {
  const { input, context, version } = target;
  const attempt = await runPiVerdictAttempts(
    {
      input,
      context,
      invocation: buildPiSkillInvocation(window.text, context.domainHint, window.startLine),
    },
    (message) => verdictResult(message, input.item.text, version),
  );
  if (attempt.ok) {
    return { ...attempt.result, usage: attempt.usage };
  }
  if (hasBeenCancelled(input)) {
    return cancelledWith(attempt.usage);
  }
  return {
    status: "error",
    code: attempt.code,
    ...(attempt.usage === undefined ? {} : { usage: attempt.usage }),
  };
};

interface WindowTally {
  readonly findings: readonly RawFindingInput[];
  readonly diagnostics: readonly ScanDiagnostic[];
  readonly usage: TokenUsage;
}

const NO_TALLY: WindowTally = {
  findings: [],
  diagnostics: [],
  usage: { input: 0, output: 0, attempts: 0 },
};

/** Sums a window's usage into the file's; a result without usage (a spawn
 * that never answered) still cost one attempt. */
const addUsage = (sum: TokenUsage, used: TokenUsage | undefined): TokenUsage => ({
  input: sum.input + (used?.input ?? 0),
  output: sum.output + (used?.output ?? 0),
  attempts: (sum.attempts ?? 0) + (used?.attempts ?? 1),
});

const mergeTally = (
  tally: WindowTally,
  result: Extract<DetectorResult, { status: "ok" }>,
): WindowTally => ({
  findings: [...tally.findings, ...result.findings],
  diagnostics: [...tally.diagnostics, ...(result.diagnostics ?? [])],
  usage: addUsage(tally.usage, result.usage),
});

/** A cancelled run still returns the findings of windows already checked;
 * without any it stays the ordinary skipped cancellation result. */
const abortedResult = (tally: WindowTally): DetectorResult => {
  if (tally.findings.length > 0) {
    return {
      status: "error",
      code: "pi-scan-aborted",
      findings: tally.findings,
      usage: tally.usage,
    };
  }
  // Nothing found, but answered windows still spent tokens: skipped keeps
  // them so the summary reports the real cost of the stopped file.
  return (tally.usage.attempts ?? 0) === 0
    ? cancelledResult
    : { ...cancelledResult, usage: tally.usage };
};

const stoppedSkipped = (
  input: DetectorInput,
  tally: WindowTally,
  result: Extract<DetectorResult, { status: "skipped" }>,
): DetectorResult => {
  if (!hasBeenCancelled(input)) {
    return result;
  }
  // The stopped window may have answered before the signal landed: its
  // usage belongs to the file even when no finding survived.
  const withUsage =
    result.usage === undefined ? tally : { ...tally, usage: addUsage(tally.usage, result.usage) };
  return abortedResult(withUsage);
};

const stoppedFailure = (
  tally: WindowTally,
  result: Extract<DetectorResult, { status: "error" }>,
): DetectorResult => ({
  status: "error",
  code: result.code,
  usage: addUsage(tally.usage, result.usage),
  ...(tally.findings.length === 0 ? {} : { findings: tally.findings }),
});

/** The result that ends a windowed file early: a skipped window (after an abort
 * the findings of earlier windows are kept) or a failed one. */
const stoppedResult = (
  input: DetectorInput,
  tally: WindowTally,
  result: Exclude<DetectorResult, { readonly status: "ok" }>,
): DetectorResult =>
  result.status === "skipped"
    ? stoppedSkipped(input, tally, result)
    : stoppedFailure(tally, result);

interface WindowRun {
  readonly tally: WindowTally;
  readonly stopped: DetectorResult | undefined;
}

const scanNextWindow = async (
  state: WindowRun,
  window: PiWindow,
  target: ScanTarget,
): Promise<WindowRun> => {
  if (state.stopped !== undefined) {
    return state;
  }
  if (hasBeenCancelled(target.input)) {
    return { tally: state.tally, stopped: abortedResult(state.tally) };
  }
  const result = await scanWindow(target, window);
  if (result.status !== "ok") {
    return {
      tally: state.tally,
      stopped: stoppedResult(target.input, state.tally, result),
    };
  }
  return { tally: mergeTally(state.tally, result), stopped: undefined };
};

const scanWindowed = async (
  target: ScanTarget,
  windows: readonly PiWindow[],
): Promise<DetectorResult> => {
  const final = await windows.reduce(
    (previous, window) => previous.then((state) => scanNextWindow(state, window, target)),
    Promise.resolve<WindowRun>({ tally: NO_TALLY, stopped: undefined }),
  );
  if (final.stopped !== undefined) {
    return final.stopped;
  }
  return {
    status: "ok",
    findings: final.tally.findings,
    diagnostics: [...final.tally.diagnostics, windowedDiagnostic(windows.length)],
    usage: final.tally.usage,
  };
};

export const scanPiFile = async (
  input: DetectorInput,
  context: PiMessageContext,
  options: PiScanFileOptions,
): Promise<DetectorResult> => {
  if (hasBeenCancelled(input)) return cancelledResult;
  if (input.item.text.length === 0) return EMPTY_FILE_RESULT;
  if (Buffer.byteLength(input.item.text, "utf8") > options.maxFileBytes) {
    return fileTooLargeResult(options.maxFileBytes);
  }
  const windows = splitIntoWindows(input.item.text, options.windowTokens);
  const [first, ...rest] = windows;
  if (first === undefined) return EMPTY_FILE_RESULT;
  const target: ScanTarget = { input, context, version: options.version };
  return rest.length === 0 ? scanWindow(target, first) : scanWindowed(target, windows);
};
