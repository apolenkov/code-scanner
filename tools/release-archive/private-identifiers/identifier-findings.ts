// Private identifier matching, line locations and redaction.
const LINE_BREAK = /\r?\n/u;

interface PrefixInput {
  readonly parts: readonly string[];
  readonly index: number;
  readonly current: string;
  readonly maxLength: number;
}

const prefixesFrom = ({ parts, index, current, maxLength }: PrefixInput): readonly string[] => {
  if (index >= parts.length) return [];
  const candidate = `${current}${parts[index] ?? ""}`;
  if (candidate.length > maxLength) return [];
  const rest = prefixesFrom({ parts, index: index + 1, current: candidate, maxLength });
  return [candidate, ...rest];
};

const matchWord = (
  word: string,
  positionsByKey: ReadonlyMap<string, readonly number[]>,
  maxLength: number,
): readonly number[] => {
  const parts = word.split(/[-_./ ]+/u);
  return parts.flatMap((_, start) =>
    prefixesFrom({ parts, index: start, current: "", maxLength }).flatMap(
      (candidate) => positionsByKey.get(candidate) ?? [],
    ),
  );
};

const positionsByKey = (identifiers: readonly string[]): ReadonlyMap<string, readonly number[]> => {
  const positions = new Map<string, number[]>();
  identifiers.forEach((name, index) => {
    const key = name.toLowerCase().replaceAll(/[-_./ ]/gu, "");
    const existing = positions.get(key);
    if (existing === undefined) positions.set(key, [index + 1]);
    else existing.push(index + 1);
  });
  return positions;
};

const WORD = /[a-z0-9]+(?:[-_./ ]+[a-z0-9]+)*/gu;
const ALNUM_RUN = /[a-z0-9]+/gu;
const REDACTED = "<redacted>";

const maxKeyLength = (byKey: ReadonlyMap<string, readonly number[]>): number =>
  Math.max(0, ...[...byKey.keys()].map((name) => name.length));

/** One-based positions in the identifier list that occur in the text. */
export const findPrivateIdentifierPositions = (
  text: string,
  identifiers: readonly string[],
): readonly number[] => {
  const byKey = positionsByKey(identifiers);
  const maxLength = maxKeyLength(byKey);
  const words = new Set(text.toLowerCase().match(WORD) ?? []);
  const positions = new Set([...words].flatMap((word) => matchWord(word, byKey, maxLength)));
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
    formatPrivateIdentifierFinding(path, position, line),
  );

interface TextPart {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

interface MatchRange {
  readonly start: number;
  readonly end: number;
}

const textParts = (word: string, offset: number): readonly TextPart[] =>
  [...word.matchAll(ALNUM_RUN)].map((match) => ({
    text: match[0],
    start: offset + match.index,
    end: offset + match.index + match[0].length,
  }));

interface RangeInput {
  readonly parts: readonly TextPart[];
  readonly startIndex: number;
  readonly byKey: ReadonlyMap<string, readonly number[]>;
  readonly maxLength: number;
}

interface PrefixWalk {
  readonly parts: readonly TextPart[];
  readonly first: TextPart;
  readonly byKey: ReadonlyMap<string, readonly number[]>;
  readonly maxLength: number;
}

const prefixRanges = (walk: PrefixWalk, index: number, key: string): readonly MatchRange[] => {
  const part = walk.parts[index];
  if (part === undefined) return [];
  const candidate = key + part.text;
  if (candidate.length > walk.maxLength) return [];
  const rest = prefixRanges(walk, index + 1, candidate);
  return walk.byKey.has(candidate) ? [{ start: walk.first.start, end: part.end }, ...rest] : rest;
};

const rangesFromPart = ({
  parts,
  startIndex,
  byKey,
  maxLength,
}: RangeInput): readonly MatchRange[] => {
  const first = parts[startIndex];
  if (first === undefined) return [];
  return prefixRanges({ parts, first, byKey, maxLength }, startIndex, "");
};

const privateMatchRanges = (
  text: string,
  identifiers: readonly string[],
): readonly MatchRange[] => {
  const byKey = positionsByKey(identifiers);
  const maxLength = maxKeyLength(byKey);
  return [...text.toLowerCase().matchAll(WORD)].flatMap((match) =>
    textParts(match[0], match.index).flatMap((_, startIndex, parts) =>
      rangesFromPart({ parts, startIndex, byKey, maxLength }),
    ),
  );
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
  if (text.toLowerCase().length !== text.length) {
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
