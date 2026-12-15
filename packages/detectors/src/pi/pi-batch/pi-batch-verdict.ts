/** Batch verdict `{"files":[…]}` parsing and per-member verification
 * (spec detector-pi-agent-batch "batch request and response"). Model output is
 * untrusted: the shape is checked strictly and every excerpt is verified
 * verbatim against the text of the file it claims to come from. */

import type { PiVerdictFinding } from "../pi-detector/verdict-schema.js";
import {
  extractJsonCandidate,
  parseModelJson,
  parsePiVerdict,
  verifyVerdictFindings,
} from "../pi-detector/verdict-schema.js";

export interface PiBatchEntry {
  /** 1-based position of the file inside the sub-batch request. */
  readonly file: number;
  readonly findings: readonly PiVerdictFinding[];
}

export type PiBatchVerdict =
  { readonly ok: true; readonly entries: readonly PiBatchEntry[] } | { readonly ok: false };

export interface BatchMemberVerification {
  readonly verified: readonly PiVerdictFinding[];
  readonly dropped: number;
  /** Dropped findings whose excerpt appears verbatim in a *different*
   * member's text — cross-file attribution is never legitimate. */
  readonly misattributed: number;
  /** A nonempty findings list with nothing verifiable — the member has
   * no evidence at all and the whole package is invalid. */
  readonly unverifiable: boolean;
}

const OPEN_TO_CLOSE: Readonly<Record<string, string>> = {
  "{": "}",
  "[": "]",
};
const CLOSERS: ReadonlySet<string> = new Set(["}", "]"]);

/** Repair budget: a truncated answer may be missing its last one or two
 * closing brackets — anything more means the model failed structurally. */
const MAX_REPAIR_CLOSERS = 2;

interface StackNode {
  readonly value: string;
  readonly rest: StackNode | undefined;
}

interface ScanState {
  /** Expected closers for the still-open `}`/`[` brackets, newest first. */
  readonly stack: StackNode | undefined;
  readonly depth: number;
  readonly inString: boolean;
  readonly escaped: boolean;
}

const stepInString = (state: ScanState, char: string): ScanState => {
  if (char === "\\") {
    return { ...state, escaped: true };
  }
  return char === '"' ? { ...state, inString: false } : state;
};

const stepOutsideString = (state: ScanState, char: string): ScanState | undefined => {
  if (char === '"') {
    return { ...state, inString: true };
  }
  const expected = OPEN_TO_CLOSE[char];
  if (expected !== undefined) {
    return {
      ...state,
      stack: { value: expected, rest: state.stack },
      depth: state.depth + 1,
    };
  }
  if (!CLOSERS.has(char)) {
    return state;
  }
  if (state.stack?.value !== char) {
    return undefined;
  }
  return { ...state, stack: state.stack.rest, depth: state.depth - 1 };
};

/** One step of the bracket scanner — `undefined` on a mismatched closer.
 * Brackets inside string literals do not count; a `\` escapes the next
 * character inside a string. */
const step = (state: ScanState, char: string): ScanState | undefined => {
  if (state.escaped) {
    return { ...state, escaped: false };
  }
  return state.inString ? stepInString(state, char) : stepOutsideString(state, char);
};

/**
 * The closing `}`/`]` still open at the end of a JSON candidate, in stack
 * order — or `""` when repair is impossible (open string, mismatched
 * closer, none or more than two missing).
 */
const INITIAL_SCAN: ScanState = {
  stack: undefined,
  depth: 0,
  inString: false,
  escaped: false,
};

const collectClosers = (node: StackNode | undefined, depth: number): string =>
  node === undefined || depth === 0 ? "" : node.value + collectClosers(node.rest, depth - 1);

export const batchClosers = (candidate: string): string => {
  const state = Array.from(candidate).reduce<ScanState | undefined>(
    (current, char) => (current === undefined ? undefined : step(current, char)),
    INITIAL_SCAN,
  );
  if (
    state === undefined ||
    state.inString ||
    state.depth === 0 ||
    state.depth > MAX_REPAIR_CLOSERS
  ) {
    return "";
  }
  return collectClosers(state.stack, state.depth);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const ENTRY_KEYS = new Set(["file", "findings"]);

const toEntry = (value: unknown, fileCount: number): PiBatchEntry | undefined => {
  if (!isRecord(value) || !Object.keys(value).every((k) => ENTRY_KEYS.has(k))) {
    return undefined;
  }
  const { file, findings } = value;
  if (
    typeof file !== "number" ||
    !Number.isInteger(file) ||
    file < 1 ||
    file > fileCount ||
    !Array.isArray(findings)
  ) {
    return undefined;
  }
  // The strict per-file verdict schema validates each finding record.
  const verdict = parsePiVerdict(JSON.stringify({ findings }));
  return verdict === undefined ? undefined : { file, findings: verdict.findings };
};

const parseCandidate = (candidate: string): unknown => {
  const direct = parseModelJson(candidate);
  if (direct !== undefined) {
    return direct;
  }
  const closers = batchClosers(candidate);
  return closers === "" ? undefined : parseModelJson(candidate + closers);
};

/**
 * Parses a batch answer: every entry must be exactly
 * `{file: integer 1..N, findings: array}`, numbers unique and covering all
 * 1..N. A truncated answer may be repaired by appending its one or two
 * missing closing brackets; anything else fails — the caller falls back
 * to the per-file path for the whole sub-batch.
 */
export const parsePiBatchVerdict = (text: string, fileCount: number): PiBatchVerdict => {
  const candidate = extractJsonCandidate(text);
  if (candidate === undefined) {
    return { ok: false };
  }
  const parsed = parseCandidate(candidate);
  if (
    !isRecord(parsed) ||
    !Object.keys(parsed).every((key) => key === "files") ||
    !Array.isArray(parsed.files)
  ) {
    return { ok: false };
  }
  // Exactly N entries: unique numbers from 1..N covering all members —
  // a duplicate or a missing number shrinks the coverage set.
  if (parsed.files.length !== fileCount) {
    return { ok: false };
  }
  const entries = parsed.files.map((value) => toEntry(value, fileCount));
  if (entries.includes(undefined)) {
    return { ok: false };
  }
  const covered = new Set(entries.map((entry) => entry?.file));
  return covered.size === fileCount
    ? { ok: true, entries: entries as readonly PiBatchEntry[] }
    : { ok: false };
};

/**
 * Verifies one member's findings: `excerpt` must be a verbatim substring
 * of the claimed line (±1) of the file with that entry's number. A
 * dropped excerpt found verbatim in a *different* member (and not in the
 * member's own text — that is a wrong line) is counted as
 * `misattributed`; losing every finding of a nonempty list makes the
 * member — and so the package — `unverifiable`.
 */
export const verifyBatchMember = (
  entry: PiBatchEntry,
  memberText: string,
  memberTexts: readonly string[],
): BatchMemberVerification => {
  const checked = entry.findings.map((finding) => ({
    finding,
    hit: verifyVerdictFindings([finding], memberText).verified[0],
  }));
  const verified = checked.flatMap(({ hit }) => (hit === undefined ? [] : [hit]));
  const droppedFindings = checked.flatMap(({ finding, hit }) =>
    hit === undefined ? [finding] : [],
  );
  const others = memberTexts.filter((_, index) => index !== entry.file - 1);
  // A quote that also sits in the member's own text is a wrong line, not a
  // quote taken from a neighbour.
  const misattributed = droppedFindings.filter(
    (finding) =>
      !memberText.includes(finding.excerpt) &&
      others.some((text) => text.includes(finding.excerpt)),
  ).length;
  return {
    verified,
    dropped: droppedFindings.length,
    misattributed,
    unverifiable: entry.findings.length > 0 && verified.length === 0,
  };
};
