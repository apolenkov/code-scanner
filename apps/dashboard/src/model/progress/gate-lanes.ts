/** Words and button rules for the server gate lanes (ADR 0017).
 * Pure: the component owns mutation state, the outcome owns the headline. */

import type { GateDto, ScanStatus } from "../../api/types.js";
import { errorWordsFor } from "../errors/error-words.js";
import { pluralize } from "../format.js";

export interface GateLane {
  readonly stream: string;
  readonly state: GateDto["state"];
  readonly glyph: string;
  readonly word: string;
  readonly pendingFiles: number;
  readonly errors: number;
  readonly detail?: string;
  /** Retry re-runs the tails. */
  readonly canRetry: boolean;
}

const LANE_ORDER = ["agw", "pi", "oss"];

/** Wire states in one place (sonarjs counts repeats across glyphs, words and rules). */
const STATE = {
  running: "running",
  ok: "ok",
  errors: "errors",
  skipped: "skipped",
  awaitingFinish: "awaiting-finish",
  retrying: "retrying",
} as const;

const GATE_GLYPHS: Readonly<Record<GateDto["state"], string>> = {
  [STATE.running]: "●",
  [STATE.ok]: "✓",
  [STATE.errors]: "!",
  [STATE.skipped]: "⊘",
  [STATE.awaitingFinish]: "⊘",
  [STATE.retrying]: "↻",
};

const errorWord = (errors: number): string =>
  errors === 1 ? "1 error" : `${String(errors)} errors`;

const retryingWord = (gate: GateDto): string => {
  if (gate.attempt !== undefined && gate.maxAttempts !== undefined) {
    return `${STATE.retrying} ${String(gate.attempt)}/${String(gate.maxAttempts)}`;
  }
  return gate.attempt === undefined ? STATE.retrying : `${STATE.retrying} ${String(gate.attempt)}`;
};

const GATE_WORDS: Readonly<Record<GateDto["state"], (gate: GateDto) => string>> = {
  [STATE.running]: () => STATE.running,
  [STATE.ok]: () => STATE.ok,
  [STATE.errors]: (gate) => errorWord(gate.errors),
  [STATE.skipped]: () => STATE.skipped,
  [STATE.awaitingFinish]: () => "awaiting finish",
  [STATE.retrying]: retryingWord,
};

const wordOf = (gate: GateDto): string => GATE_WORDS[gate.state](gate);

/** One human phrase for the lane's failure, never the raw code. */
const detailOf = (stream: string, gate: GateDto): string | undefined => {
  if (gate.lastError === undefined) {
    return undefined;
  }
  const words = errorWordsFor(gate.lastError);
  return `Stream ${stream} ${words.what}. ${words.fix}`;
};

export const gateLaneOf = (stream: string, gate: GateDto, status: ScanStatus): GateLane => {
  const detail = detailOf(stream, gate);
  const stopped =
    gate.state === STATE.retrying && status.startsWith("stopped-") && gate.attempt === undefined;
  return {
    stream,
    state: gate.state,
    glyph: stopped ? "■" : GATE_GLYPHS[gate.state],
    word: stopped ? "stopped" : wordOf(gate),
    pendingFiles: gate.pendingFiles,
    errors: gate.errors,
    ...(detail === undefined ? {} : { detail }),
    // The server retries only pending files: an unread one is an error
    // that no retry picks up.
    canRetry: gate.state === STATE.errors && gate.pendingFiles > 0 && status !== STATE.running,
  };
};

/** Render order: AGW, Pi, oss, then anything else alphabetically. */
export const orderGateStreams = (
  gates: Readonly<Record<string, unknown>>,
  selected: readonly string[],
): readonly string[] => {
  const names = new Set([...selected, ...Object.keys(gates)]);
  const known = LANE_ORDER.filter((stream) => names.has(stream));
  const rest = [...names]
    .filter((stream) => !LANE_ORDER.includes(stream))
    .sort((left, right) => left.localeCompare(right));
  return [...known, ...rest];
};

/** Only live tails can age into stalled, even if counters already settled. */
export const hasPendingGateWork = (gate: GateDto): boolean =>
  gate.pendingFiles > 0 &&
  (gate.state === STATE.running || gate.state === STATE.errors || gate.state === STATE.retrying);

export interface CanSkipInput {
  readonly gate: GateDto;
  readonly status: ScanStatus;
  readonly stalled: boolean;
  readonly interrupted?: boolean;
}

/** Skip runs only while the scan runs and the stream still moves.
 * A running scan without its lease cannot skip: the server has no
 * live job and answers not-running. */
export const canSkipStream = ({
  gate,
  status,
  stalled,
  interrupted = false,
}: CanSkipInput): boolean =>
  status === "running" &&
  !interrupted &&
  hasPendingGateWork(gate) &&
  (gate.state === STATE.running || stalled);

export const activeRetry = (
  gates: Readonly<Record<string, GateDto>> | undefined,
): readonly [string, GateDto] | undefined =>
  Object.entries(gates ?? {}).find(([, gate]) => gate.activeRetry === true);

export const waitingNames = (
  waiting: readonly string[],
  gates: Readonly<Record<string, GateDto>>,
): string => waiting.map((stream) => gates[stream]?.pendingTool ?? stream).join(", ");

/** Scan-level finish button, or undefined when nothing waits for it. */
export const finishSkippedLabel = (
  gates: Readonly<Record<string, GateDto>>,
): string | undefined => {
  const waiting = Object.keys(gates)
    .filter((stream) => gates[stream]?.state === STATE.awaitingFinish)
    .sort((left, right) => left.localeCompare(right));
  if (waiting.length === 0) {
    return undefined;
  }
  const files = waiting.reduce((sum, stream) => sum + (gates[stream]?.pendingFiles ?? 0), 0);
  const count = files > 0 ? `: ${pluralize(files, "file")}` : "";
  return `Finish skipped (${waitingNames(waiting, gates)}${count})`;
};
