// Private identifier matching, line locations and redaction.
const LINE_BREAK = /\r?\n/u;

const positionsByKey = (identifiers: readonly string[]): ReadonlyMap<string, readonly number[]> => {
  const positions = new Map<string, number[]>();
  identifiers.forEach((name, index) => {
    const key = normalizeText(name).replaceAll(/[-_./ ]/gu, "");
    const existing = positions.get(key);
    if (existing === undefined) positions.set(key, [index + 1]);
    else existing.push(index + 1);
  });
  return positions;
};

const WORD = /[\p{L}\p{N}\p{M}]+(?:[-_./ ]+[\p{L}\p{N}\p{M}]+)*/gu;
const RUN =
  /(?<latin>\p{Script=Latin}[\p{Script=Latin}\p{M}]*)|(?<digits>\p{N}[\p{N}\p{M}]*)|(?<gap>[-_./ ]+)|[^\p{Script=Latin}\p{N}\-_./ ]+/gu;

type RunKind = "latin" | "digits" | "gap" | "other";

// A name ends at a separator and where a letter of another script is glued to it: "acme" and "srv01"
// are found with a Cyrillic ending. The letters of one script and a digit after a letter keep it
// inside a longer word: "caf" is not found in "café", nor "acme" in "acme1".
const isNameEdge = (own: RunKind, neighbour: RunKind): boolean =>
  neighbour === "gap" ||
  (neighbour === "other" && own !== "other") ||
  (neighbour === "latin" && own === "other");

const runKind = ({ groups }: RegExpExecArray): RunKind => {
  if (groups?.latin !== undefined) return "latin";
  if (groups?.digits !== undefined) return "digits";
  return groups?.gap === undefined ? "other" : "gap";
};

interface Run {
  readonly text: string;
  readonly start: number;
  readonly opens: boolean;
  readonly closes: boolean;
}

/** The runs of one kind of character, without separators, and whether a name may start or end there. */
const runsOf = (word: string): readonly Run[] => {
  const matches = [...word.matchAll(RUN)];
  const kinds = matches.map((match) => runKind(match));
  return matches.flatMap(({ 0: text, index }, position) => {
    const kind = kinds[position] ?? "gap";
    if (kind === "gap") return [];
    const opens = isNameEdge(kind, kinds[position - 1] ?? "gap");
    const closes = isNameEdge(kind, kinds[position + 1] ?? "gap");
    return [{ text, start: index, opens, closes }];
  });
};

const REDACTED = "<redacted>";

const normalizeText = (text: string): string =>
  text.normalize("NFC").toLowerCase().normalize("NFC");

interface WordIndex {
  readonly compact: string;
  readonly starts: ReadonlyMap<number, number>;
  readonly ends: ReadonlyMap<number, number>;
}

interface MatchRange {
  readonly start: number;
  readonly end: number;
}

/** Remove allowed separators, retaining original offsets where a name may start or end. */
const indexWord = (word: string, compact: string, offset: number): WordIndex => {
  const starts = new Map<number, number>();
  const ends = new Map<number, number>();
  let length = 0;
  for (const { text, start, opens, closes } of runsOf(word)) {
    if (opens) starts.set(length, offset + start);
    length += text.length;
    if (closes) ends.set(length, offset + start + text.length);
  }
  return { compact, starts, ends };
};

/** Native substring search avoids recursive prefix expansion, even for long segmented keys. */
function* keyRanges(word: WordIndex, key: string): Generator<MatchRange> {
  let index = word.compact.indexOf(key);
  while (index !== -1) {
    const start = word.starts.get(index);
    const end = word.ends.get(index + key.length);
    if (start !== undefined && end !== undefined) yield { start, end };
    index = word.compact.indexOf(key, index + 1);
  }
}

const SEPARATORS = /[-_./ ]+/gu;
const NON_PLAIN = /[^\p{L}\p{N}]/u;
const ASCII_KEY = /^[a-z0-9]+$/u;
// A complete ASCII letter/digit name meets another script or a word edge, not another
// Latin letter or any number. In a mark-free, unsegmented word these ranges cannot overlap.
const ASCII_NAMES = /(?<![\p{Script=Latin}\p{N}])[a-z0-9]+(?![\p{Script=Latin}\p{N}])/gu;

/** The keys whose letters occur in the word at all; few words need the slower check of their edges. */
const candidateKeys = (compact: string, keys: Iterable<string>): readonly string[] =>
  [...keys].filter((key) => key !== "" && compact.includes(key));

const onlyAscii = (word: string, keys: readonly string[]): boolean =>
  !NON_PLAIN.test(word) && keys.every((key) => ASCII_KEY.test(key));

const matchingAscii = (word: string, keys: readonly string[]): readonly string[] => {
  const remaining = new Set(keys);
  const found: string[] = [];
  for (const [name] of word.matchAll(ASCII_NAMES)) {
    if (remaining.delete(name)) found.push(name);
    if (remaining.size === 0) break;
  }
  return found;
};

const matchingKeys = (word: string, keys: Iterable<string>): readonly string[] => {
  const compact = word.replaceAll(SEPARATORS, "");
  const candidates = candidateKeys(compact, keys);
  if (candidates.length === 0) return [];
  if (onlyAscii(word, candidates)) return matchingAscii(word, candidates);
  const indexed = indexWord(word, compact, 0);
  return candidates.filter((key) => keyRanges(indexed, key).next().done === false);
};

const positionsWithin = (
  text: string,
  byKey: ReadonlyMap<string, readonly number[]>,
): readonly number[] => {
  const remaining = new Set(byKey.keys());
  remaining.delete("");
  const found = new Set<string>();
  const words = new Set(text.match(WORD) ?? []);
  for (const word of words) {
    for (const key of matchingKeys(word, remaining)) {
      found.add(key);
      remaining.delete(key);
    }
    if (remaining.size === 0) break;
  }
  return [...found].flatMap((key) => byKey.get(key) ?? []);
};

/** One-based positions in the identifier list that occur in the text. */
export const findPrivateIdentifierPositions = (
  text: string,
  identifiers: readonly string[],
): readonly number[] => {
  const byKey = positionsByKey(identifiers);
  const normalized = normalizeText(text);
  const positions = new Set(positionsWithin(normalized, byKey));
  return [...positions].toSorted((left, right) => left - right);
};

export interface PrivateIdentifierOccurrence {
  readonly position: number;
  readonly line: number;
}

/** One finding per list position and line, ordered by location. */
export const findPrivateIdentifierOccurrences = (
  text: string,
  identifiers: readonly string[],
): readonly PrivateIdentifierOccurrence[] => {
  const seen = new Map<string, PrivateIdentifierOccurrence>();
  text.split(LINE_BREAK).forEach((lineText, index) => {
    const line = index + 1;
    for (const position of findPrivateIdentifierPositions(lineText, identifiers)) {
      seen.set(`${String(position)}:${String(line)}`, { position, line });
    }
  });
  return [...seen.values()].toSorted(
    (left, right) => left.line - right.line || left.position - right.position,
  );
};

export const formatPrivateIdentifierFinding = (
  path: string,
  position: number,
  line?: number,
): string => {
  const location = line === undefined ? path : `${path}:${String(line)}`;
  return `private identifier #${String(position)} in ${location}`;
};

export const findPrivateIdentifierTextFindings = (
  path: string,
  text: string,
  identifiers: readonly string[],
): readonly string[] =>
  findPrivateIdentifierOccurrences(text, identifiers).map(({ position, line }) =>
    formatPrivateIdentifierFinding(redactPrivateIdentifiers(path, identifiers), position, line),
  );

const asciiMatchRanges = (
  word: string,
  offset: number,
  keys: ReadonlySet<string>,
): readonly MatchRange[] =>
  [...word.matchAll(ASCII_NAMES)]
    .filter((match) => keys.has(match[0]))
    .map((match) => ({ start: offset + match.index, end: offset + match.index + match[0].length }));

const privateMatchRanges = (text: string, keys: readonly string[]): readonly MatchRange[] => {
  return [...text.matchAll(WORD)].flatMap((match) => {
    const word = match[0];
    const compact = word.replaceAll(SEPARATORS, "");
    const candidates = candidateKeys(compact, keys);
    if (candidates.length === 0) return [];
    if (onlyAscii(word, candidates))
      return asciiMatchRanges(word, match.index, new Set(candidates));
    const indexed = indexWord(word, compact, match.index);
    return candidates.flatMap((key) => [...keyRanges(indexed, key)]);
  });
};

const mergeRanges = (ranges: readonly MatchRange[]): readonly MatchRange[] => {
  const sorted = [...ranges].toSorted((left, right) => left.start - right.start);
  const merged: MatchRange[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && range.start <= last.end) {
      merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
    } else {
      merged.push(range);
    }
  }
  return merged;
};

const renderRanges = (text: string, ranges: readonly MatchRange[]): string => {
  const parts: string[] = [];
  let cursor = 0;
  for (const { start, end } of ranges) {
    parts.push(text.slice(cursor, start), REDACTED);
    cursor = end;
  }
  parts.push(text.slice(cursor));
  return parts.join("");
};

const redactAsciiNames = (text: string, normalized: string, keys: ReadonlySet<string>): string => {
  if (text === normalized) {
    return text.replaceAll(ASCII_NAMES, (name) => (keys.has(name) ? REDACTED : name));
  }
  return renderRanges(text, asciiMatchRanges(normalized, 0, keys));
};

const directRedaction = (
  text: string,
  normalized: string,
  keys: readonly string[],
): string | undefined => {
  if (NON_PLAIN.test(normalized)) return undefined;
  const candidates = candidateKeys(normalized, keys);
  if (candidates.length === 0) return text;
  if (!candidates.every((key) => ASCII_KEY.test(key))) return undefined;
  return redactAsciiNames(text, normalized, new Set(candidates));
};

const redactionText = (text: string): { normalized: string; stable: boolean } => {
  const composed = text.normalize("NFC");
  const lower = composed.toLowerCase();
  const normalized = lower.normalize("NFC");
  // Reuse the conversion only when its input was identical; the original offset guard is unchanged.
  const originalLower = composed === text ? lower : text.toLowerCase();
  return { normalized, stable: normalized === originalLower && normalized.length === text.length };
};

/** Replace private identifier matches in text with a neutral placeholder. */
export const redactPrivateIdentifiers = (text: string, identifiers: readonly string[]): string => {
  const { normalized, stable } = redactionText(text);
  // Normalization or case conversion may change offsets; never emit the original matched path then.
  if (!stable) {
    return findPrivateIdentifierPositions(text, identifiers).length > 0 ? REDACTED : text;
  }
  const keys = [...positionsByKey(identifiers).keys()];
  const direct = directRedaction(text, normalized, keys);
  if (direct !== undefined) return direct;
  return renderRanges(text, mergeRanges(privateMatchRanges(normalized, keys)));
};

export const findPrivateIdentifierPathFindings = (
  path: string,
  identifiers: readonly string[],
): readonly string[] => {
  const positions = findPrivateIdentifierPositions(path, identifiers);
  if (positions.length === 0) return [];
  const location = redactPrivateIdentifiers(path, identifiers);
  return positions.map((position) => formatPrivateIdentifierFinding(location, position));
};
