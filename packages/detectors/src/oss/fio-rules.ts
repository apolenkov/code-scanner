// FIO engine — the single owner of the `person-name` kind (spec
// detector-oss-rules-fio: "FIO — in-process regex in worker_threads", "one
// owner per finding kind", design D4). Pure functions + data: no I/O, so
// the same logic runs both in-process (tests) and in worker_threads (the
// pool receives patterns/stoplist/rosterKeys via workerData — see
// fio.worker.ts).
//
// Patterns are bounded: only concatenations of character classes, no
// nested quantifiers — pathological input is linear in text length.

import type { Confidence } from "@codescan/core";

/** Regex description for worker transfer (RegExp cannot be cloned into workerData). */
export interface RegexSpec {
  readonly source: string;
  readonly flags: string;
}

/** FIO match before normalization into a Finding (normalizeFinding does it). */
export interface FioMatch {
  /** Raw matched text — masked during normalization. */
  readonly excerpt: string;
  /** 1-based line number. */
  readonly startLine: number;
  readonly endLine: number;
  readonly confidence: Confidence;
}

const CYR_UPPER = "[А-ЯЁ]";
const CYR_LOWER = "[а-яё]";
const WORD = `${CYR_UPPER}${CYR_LOWER}{2,}(?:-${CYR_UPPER}${CYR_LOWER}{2,})?`;
const INITIALS = String.raw`${CYR_UPPER}\.(?:\s?${CYR_UPPER}\.)?`;
/** "Not a letter/digit" boundary on the left — a lookbehind so the
 * separator is not consumed (otherwise adjacent names separated by a
 * comma would eat each other's separator). */
const LEFT_BOUNDARY = "(?<![А-ЯЁа-яёA-Za-z0-9_])";

/** "Surname I. O." / "Surname I." */
const SURNAME_INITIALS = String.raw`${LEFT_BOUNDARY}${WORD}\s+${INITIALS}`;
/** "I. O. Surname" / "I. Surname". */
const INITIALS_SURNAME = String.raw`${LEFT_BOUNDARY}${INITIALS}\s?${WORD}`;
/** "Name Surname" — the noisiest pattern, applied only with the stoplist
 * filter. Zero-width lookahead + capture group: chains like "Wrote Ivan
 * Smirnov" yield both pairs ("Wrote Ivan" and "Ivan Smirnov") — a plain
 * greedy match would consume "Ivan" and lose the real name. The match is
 * read from found[1]. */
const NAME_SURNAME = String.raw`${LEFT_BOUNDARY}(?=(${WORD}\s+${WORD}))`;

export const FIO_PATTERNS: readonly RegexSpec[] = [
  { source: SURNAME_INITIALS, flags: "gu" },
  { source: INITIALS_SURNAME, flags: "gu" },
  { source: NAME_SURNAME, flags: "gu" },
];

/**
 * Stoplist of frequent non-names (spec: "a stoplist of frequent
 * non-names MUST be applied"). Checked per match word: any word from the
 * list discards the finding.
 */
export const FIO_STOPLIST: readonly string[] = [
  "версия",
  "ошибка",
  "файл",
  "модуль",
  "пакет",
  "сборка",
  "релиз",
  "лицензия",
  "пример",
  "внимание",
  "примечание",
  "авторские",
  "права",
  "apache",
  "license",
  "copyright",
  "node",
  "git",
  "pull",
  "request",
  "merge",
  "type",
  "error",
  "warning",
  "info",
  "debug",
  "public",
  "private",
  "internal",
  "source",
  "data",
  "code",
  "todo",
  "fixme",
  "null",
  "undefined",
];

interface ScanOptions {
  /** Normalized keys of roster entries (--names-file), see rosterKeysOf. */
  readonly rosterKeys?: ReadonlySet<string>;
}

const LINE_BREAK_PATTERN = /\n/g;
const WORD_PATTERN = /[А-ЯЁа-яё]+(?:-[А-ЯЁа-яё]+)?/gu;
const MIN_FULL_WORD_LENGTH = 2;
const SINGLE_CHAR = 1;

/** Line-start offsets — one pass over the text instead of split(). */
const lineStartOffsets = (text: string): readonly number[] => [
  0,
  ...[...text.matchAll(LINE_BREAK_PATTERN)].map((match) => match.index + 1),
];

type LineRange = readonly [number, number];

/** 1-based line number for an offset (binary search over line starts). */
const lineAtOffset = (
  starts: readonly number[],
  offset: number,
  [low, high]: LineRange = [0, starts.length],
): number => {
  if (low >= high) return low;
  const middle = Math.floor((low + high) / 2);
  return (starts[middle] ?? Number.POSITIVE_INFINITY) <= offset
    ? lineAtOffset(starts, offset, [middle + 1, high])
    : lineAtOffset(starts, offset, [low, middle]);
};

/** Match words in lower-case: "Petrov P. P." → ["petrov","p","p"]. */
const matchWords = (excerpt: string): readonly string[] =>
  (excerpt.match(WORD_PATTERN) ?? []).map((word) => word.toLowerCase());

const compareChars = (a: string, b: string): number => a.localeCompare(b);

/**
 * Key for roster comparison: `surname|initials`. The surname is the last
 * full word of the match (the only one in both "I. O. Surname" and
 * "Surname I. O."); for "Name Surname" the name additionally contributes
 * its first letter. Single-letter words are initials, sorted.
 * @testOnly exported for the key-contract tests; production reaches it
 * through scanTextForNames.
 */
export const candidateKey = (words: readonly string[]): string | undefined => {
  const initials = words
    .filter((word) => word.length === SINGLE_CHAR)
    .toSorted(compareChars)
    .join("");
  const full = words.filter((word) => word.length > MIN_FULL_WORD_LENGTH - 1);
  const surname = full[full.length - 1];
  if (surname === undefined || surname.length < MIN_FULL_WORD_LENGTH) {
    return undefined;
  }
  const nameInitial =
    full.length > 1 && initials.length === 0 ? (full[0] ?? "").slice(0, SINGLE_CHAR) : "";
  const merged = (initials + nameInitial).split("").toSorted(compareChars).join("");
  return `${surname}|${merged}`;
};

/** Keys of a roster entry, shared with candidateKey: `surname|initials`.
 * Words are extracted with the same WORD_PATTERN the match side uses, so
 * "Иванов П." and "Пётр Иванов" produce the same key "иванов|п".
 * A one-word entry ("Surname" alone) yields nothing — "surname|" can
 * never equal a candidate key, and no name material exists to dedupe
 * on. Entries of ≥2 words emit both edge-word surname readings —
 * "Surname Name…" and "Name Surname" orders both occur in rosters. */
export const rosterKeysOf = (entry: string): readonly string[] => {
  const words = (entry.match(WORD_PATTERN) ?? []).map((word) => word.toLowerCase());
  const first = words[0];
  const second = words[1];
  if (first === undefined || second === undefined) {
    return [];
  }
  const initials = words
    .slice(1)
    .map((word) => word.slice(0, SINGLE_CHAR))
    .toSorted(compareChars)
    .join("");
  const keys = [
    // An initial can never be a match's surname — only full words serve.
    ...(first.length >= MIN_FULL_WORD_LENGTH
      ? [`${first}|${initials}`, `${first}|${second.slice(0, SINGLE_CHAR)}`]
      : []),
    ...(second.length >= MIN_FULL_WORD_LENGTH ? [`${second}|${first.slice(0, SINGLE_CHAR)}`] : []),
  ];
  return [...new Set(keys)];
};

const isStoplisted = (words: readonly string[]): boolean =>
  words.some((word) => FIO_STOPLIST.includes(word));

interface MatchContext {
  readonly lineStarts: readonly number[];
  readonly rosterKeys: ReadonlySet<string> | undefined;
}

interface SpanMatch {
  readonly span: string;
  readonly match: FioMatch;
}

/** One match → FioMatch or null (stoplist/duplicate); a kept match keeps
 * its span key for the caller to record. */
const toMatch = (
  found: RegExpMatchArray,
  context: MatchContext,
  seen: ReadonlySet<string>,
): SpanMatch | null => {
  // lookahead patterns carry text in found[1]; plain ones — in found[0].
  const excerpt = found[1] ?? found[0];
  const start = found.index ?? 0;
  // One dedup key per match — a single expression behind has+add.
  const span = `${String(start)}:${String(start + excerpt.length)}`;
  const words = matchWords(excerpt);
  if (isStoplisted(words) || seen.has(span)) {
    return null;
  }
  const candidate = candidateKey(words);
  const rostered = candidate !== undefined && (context.rosterKeys?.has(candidate) ?? false);
  return {
    span,
    match: {
      excerpt,
      startLine: lineAtOffset(context.lineStarts, start),
      endLine: lineAtOffset(context.lineStarts, start + excerpt.length),
      confidence: rostered ? "high" : "low",
    },
  };
};

interface ScanState {
  readonly seen: ReadonlySet<string>;
  readonly matches: readonly FioMatch[];
}

interface ScanSpecInput {
  readonly text: string;
  readonly context: MatchContext;
  readonly state: ScanState;
  readonly spec: RegexSpec;
}

const scanSpec = ({ text, context, state, spec }: ScanSpecInput): ScanState => {
  const pattern = new RegExp(spec.source, spec.flags);
  const added = [...text.matchAll(pattern)]
    .map((found) => toMatch(found, context, state.seen))
    .filter((item): item is SpanMatch => item !== null);
  return {
    seen: new Set([...state.seen, ...added.map((item) => item.span)]),
    matches: [...state.matches, ...added.map((item) => item.match)],
  };
};

/**
 * Scans text for FIO. A roster hit → confidence high, otherwise low
 * (spec: regex-only → low, roster → high). Dedup on (start,end) —
 * patterns must not produce the same finding twice.
 */
export const scanTextForNames = (text: string, options: ScanOptions = {}): readonly FioMatch[] => {
  const context: MatchContext = {
    lineStarts: lineStartOffsets(text),
    rosterKeys: options.rosterKeys,
  };
  return FIO_PATTERNS.reduce<ScanState>((state, spec) => scanSpec({ text, context, state, spec }), {
    seen: new Set(),
    matches: [],
  }).matches;
};
