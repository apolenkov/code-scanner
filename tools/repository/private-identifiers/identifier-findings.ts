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

interface WordBoundary {
  readonly word: RegExp;
  readonly part: RegExp;
  readonly acceptsKey: (key: string) => boolean;
}

const ASCII_KEY = /^[a-z0-9]+$/u;

// A Latin name is also searched by ASCII boundaries: letters of another script glued to it,
// such as an inflected ending, form one Unicode word with the name and would hide it.
const WORD_BOUNDARIES: readonly WordBoundary[] = [
  {
    word: /[\p{L}\p{N}\p{M}]+(?:[-_./ ]+[\p{L}\p{N}\p{M}]+)*/gu,
    part: /[\p{L}\p{N}\p{M}]+/gu,
    acceptsKey: () => true,
  },
  {
    word: /[a-z0-9]+(?:[-_./ ]+[a-z0-9]+)*/gu,
    part: /[a-z0-9]+/gu,
    acceptsKey: (key) => ASCII_KEY.test(key),
  },
];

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

/** Remove allowed separators, retaining original offsets at whole-part boundaries. */
const indexWord = (word: string, offset: number, partPattern: RegExp): WordIndex => {
  const starts = new Map<number, number>();
  const ends = new Map<number, number>();
  const parts: string[] = [];
  let length = 0;
  for (const part of word.matchAll(partPattern)) {
    starts.set(length, offset + part.index);
    parts.push(part[0]);
    length += part[0].length;
    ends.set(length, offset + part.index + part[0].length);
  }
  return { compact: parts.join(""), starts, ends };
};

/** Native substring search avoids recursive prefix expansion, even for long segmented keys. */
const keyRanges = (word: WordIndex, key: string): readonly MatchRange[] => {
  if (key === "") return [];
  const ranges: MatchRange[] = [];
  let index = word.compact.indexOf(key);
  while (index !== -1) {
    const start = word.starts.get(index);
    const end = word.ends.get(index + key.length);
    if (start !== undefined && end !== undefined) ranges.push({ start, end });
    index = word.compact.indexOf(key, index + 1);
  }
  return ranges;
};

const positionsWithin = (
  text: string,
  byKey: ReadonlyMap<string, readonly number[]>,
  { word, part, acceptsKey }: WordBoundary,
): readonly number[] => {
  const entries = [...byKey].filter(([key]) => acceptsKey(key));
  const words = new Set([...text.matchAll(word)].map(([found]) => found));
  return [...words].flatMap((found) => {
    const indexed = indexWord(found, 0, part);
    return entries.flatMap(([key, positions]) =>
      keyRanges(indexed, key).length === 0 ? [] : positions,
    );
  });
};

/** One-based positions in the identifier list that occur in the text. */
export const findPrivateIdentifierPositions = (
  text: string,
  identifiers: readonly string[],
): readonly number[] => {
  const byKey = positionsByKey(identifiers);
  const normalized = normalizeText(text);
  const positions = new Set(
    WORD_BOUNDARIES.flatMap((boundary) => positionsWithin(normalized, byKey, boundary)),
  );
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

const privateMatchRanges = (
  text: string,
  identifiers: readonly string[],
): readonly MatchRange[] => {
  const allKeys = [...positionsByKey(identifiers).keys()];
  const normalized = normalizeText(text);
  return WORD_BOUNDARIES.flatMap(({ word, part, acceptsKey }) => {
    const keys = allKeys.filter((key) => acceptsKey(key));
    return [...normalized.matchAll(word)].flatMap((match) => {
      const indexed = indexWord(match[0], match.index, part);
      return keys.flatMap((key) => keyRanges(indexed, key));
    });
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

/** Replace private identifier matches in text with a neutral placeholder. */
export const redactPrivateIdentifiers = (text: string, identifiers: readonly string[]): string => {
  const normalized = normalizeText(text);
  // Normalization or case conversion may change offsets; never emit the original matched path then.
  if (normalized !== text.toLowerCase() || normalized.length !== text.length) {
    return findPrivateIdentifierPositions(text, identifiers).length > 0 ? REDACTED : text;
  }
  const ranges = mergeRanges(privateMatchRanges(text, identifiers));
  if (ranges.length === 0) return text;
  const parts: string[] = [];
  let cursor = 0;
  for (const range of ranges) {
    parts.push(text.slice(cursor, range.start), REDACTED);
    cursor = range.end;
  }
  parts.push(text.slice(cursor));
  return parts.join("");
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
