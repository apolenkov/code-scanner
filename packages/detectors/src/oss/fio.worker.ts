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
const patterns = init.patterns.map(
  (spec) => new RegExp(spec.source, spec.flags),
);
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

const lineAt = (starts: readonly number[], offset: number): number => {
  const bounds = { low: 0, high: starts.length };
  while (bounds.low < bounds.high) {
    const middle = Math.floor((bounds.low + bounds.high) / 2);
    if ((starts[middle] ?? Number.POSITIVE_INFINITY) <= offset) {
      bounds.low = middle + 1;
    } else {
      bounds.high = middle;
    }
  }
  return bounds.low;
};

const compareChars = (a: string, b: string): number => a.localeCompare(b);

const keyOf = (words: readonly string[]): string | undefined => {
  const initials = words
    .filter((w) => w.length === SINGLE_CHAR)
    .sort(compareChars)
    .join("");
  const full = words.filter((w) => w.length > MIN_FULL_WORD - 1);
  const surname = full[full.length - 1];
  if (surname === undefined || surname.length < MIN_FULL_WORD) {
    return undefined;
  }
  const nameInitial =
    full.length > 1 && initials.length === 0
      ? (full[0] ?? "").slice(0, SINGLE_CHAR)
      : "";
  return `${surname}|${(initials + nameInitial).split("").sort(compareChars).join("")}`;
};

const toMatch = (
  found: RegExpMatchArray,
  starts: readonly number[],
  seen: Set<string>,
): OutMatch | null => {
  // lookahead patterns carry text in found[1]; plain ones — in found[0].
  const excerpt = found[1] ?? found[0];
  const start = found.index ?? 0;
  // One dedup key per match — mirrors fio-rules.ts.
  const span = `${start}:${start + excerpt.length}`;
  const words = (excerpt.match(WORD_PATTERN) ?? []).map((w) => w.toLowerCase());
  if (words.some((w) => stoplist.has(w)) || seen.has(span)) {
    return null;
  }
  const candidate = keyOf(words);
  seen.add(span);
  return {
    excerpt,
    startLine: lineAt(starts, start),
    endLine: lineAt(starts, start + excerpt.length),
    confidence:
      candidate !== undefined && rosterKeys.has(candidate) ? "high" : "low",
  };
};

const scan = (text: string): readonly OutMatch[] => {
  const starts = lineStartsOf(text);
  const seen = new Set<string>();
  const out: OutMatch[] = [];
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    for (const found of text.matchAll(pattern)) {
      const match = toMatch(found, starts, seen);
      if (match !== null) {
        out.push(match);
      }
    }
  }
  return out;
};

// Tinypool calls the default export once per pool.run() task.
export default function fioScan(task: Task): readonly OutMatch[] {
  return scan(task.text);
}
