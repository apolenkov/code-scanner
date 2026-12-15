// Tinypool worker entry (spec: "processing MUST run in a worker_threads
// pool without blocking the event loop"). The file is self-contained —
// Node type-stripping does not resolve `./x.js` → `./x.ts`, and tsc-emit
// forbids `.ts` specifiers, so workerData carries the data
// (patterns/stoplist/rosterKeys) and the mini-loop matches fio-rules.ts.
// Parity is covered by fio-pool.test.ts: worker vs scanTextForNames.

import Tinypool from "tinypool";

interface RegexSpec {
  readonly source: string;
  readonly flags: string;
}

interface WorkerInit {
  readonly patterns: readonly RegexSpec[];
  readonly stoplist: readonly string[];
  readonly rosterKeys: readonly string[];
}

interface Task {
  readonly text: string;
}

interface OutMatch {
  readonly excerpt: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly confidence: "low" | "high";
}

// Tinypool reserves workerData[0] for itself; user data comes via the getter.
const init = Tinypool.workerData as WorkerInit;
const patterns = init.patterns.map((spec) => new RegExp(spec.source, spec.flags));
const stoplist = new Set(init.stoplist);
const rosterKeys = new Set(init.rosterKeys);

const LINE_BREAK = /\n/g;
const WORD_PATTERN = /[А-ЯЁа-яё]+(?:-[А-ЯЁа-яё]+)?/gu;
const SINGLE_CHAR = 1;
const MIN_FULL_WORD = 2;

const lineStartsOf = (text: string): readonly number[] => [
  0,
  ...[...text.matchAll(LINE_BREAK)].map((m) => m.index + 1),
];

type LineRange = readonly [number, number];

const lineAt = (
  starts: readonly number[],
  offset: number,
  [low, high]: LineRange = [0, starts.length],
): number => {
  if (low >= high) return low;
  const middle = Math.floor((low + high) / 2);
  return (starts[middle] ?? Number.POSITIVE_INFINITY) <= offset
    ? lineAt(starts, offset, [middle + 1, high])
    : lineAt(starts, offset, [low, middle]);
};

const compareChars = (a: string, b: string): number => a.localeCompare(b);

const keyOf = (words: readonly string[]): string | undefined => {
  const initials = words
    .filter((w) => w.length === SINGLE_CHAR)
    .toSorted(compareChars)
    .join("");
  const full = words.filter((w) => w.length > MIN_FULL_WORD - 1);
  const surname = full[full.length - 1];
  if (surname === undefined || surname.length < MIN_FULL_WORD) {
    return undefined;
  }
  const nameInitial =
    full.length > 1 && initials.length === 0 ? (full[0] ?? "").slice(0, SINGLE_CHAR) : "";
  return `${surname}|${(initials + nameInitial).split("").toSorted(compareChars).join("")}`;
};

interface SpanOutMatch {
  readonly span: string;
  readonly match: OutMatch;
}

const toMatch = (
  found: RegExpMatchArray,
  starts: readonly number[],
  seen: ReadonlySet<string>,
): SpanOutMatch | null => {
  // lookahead patterns carry text in found[1]; plain ones — in found[0].
  const excerpt = found[1] ?? found[0];
  const start = found.index ?? 0;
  // One dedup key per match — mirrors fio-rules.ts.
  const span = `${String(start)}:${String(start + excerpt.length)}`;
  const words = (excerpt.match(WORD_PATTERN) ?? []).map((w) => w.toLowerCase());
  if (words.some((w) => stoplist.has(w)) || seen.has(span)) {
    return null;
  }
  const candidate = keyOf(words);
  return {
    span,
    match: {
      excerpt,
      startLine: lineAt(starts, start),
      endLine: lineAt(starts, start + excerpt.length),
      confidence: candidate !== undefined && rosterKeys.has(candidate) ? "high" : "low",
    },
  };
};

interface ScanState {
  readonly seen: ReadonlySet<string>;
  readonly out: readonly OutMatch[];
}

interface ScanPatternInput {
  readonly text: string;
  readonly starts: readonly number[];
  readonly state: ScanState;
  readonly pattern: RegExp;
}

const scanPattern = ({ text, starts, state, pattern }: ScanPatternInput): ScanState => {
  const added = [...text.matchAll(pattern)]
    .map((found) => toMatch(found, starts, state.seen))
    .filter((item): item is SpanOutMatch => item !== null);
  return {
    seen: new Set([...state.seen, ...added.map((item) => item.span)]),
    out: [...state.out, ...added.map((item) => item.match)],
  };
};

const scan = (text: string): readonly OutMatch[] => {
  const starts = lineStartsOf(text);
  return patterns
    .map((pattern) => new RegExp(pattern.source, pattern.flags))
    .reduce<ScanState>((state, pattern) => scanPattern({ text, starts, state, pattern }), {
      seen: new Set(),
      out: [],
    }).out;
};

// Tinypool calls the named `fioScan` export once per pool.run() task.
export const fioScan = (task: Task): readonly OutMatch[] => scan(task.text);
