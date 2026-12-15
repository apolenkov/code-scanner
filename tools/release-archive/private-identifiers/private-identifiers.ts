// Private identifier list lookup, validation and matching for the stop-list
// gate. The list is local state outside the repository: an explicit path in
// CODESCAN_PRIVATE_IDENTIFIERS or ~/.config/code-scanner/private-identifiers.json.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const PRIVATE_IDENTIFIERS_ENV = "CODESCAN_PRIVATE_IDENTIFIERS";
export const REQUIRE_PRIVATE_IDENTIFIERS_ENV = "CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS";
const DEFAULT_PATH = [".config", "code-scanner", "private-identifiers.json"] as const;
const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const realPath = (path: string): string => {
  if (existsSync(path)) return realpathSync(path);
  const absolute = resolve(path);
  const parent = dirname(absolute);
  if (parent === absolute) return absolute;
  return join(realPath(parent), basename(absolute));
};

const isInside = (root: string, path: string): boolean => {
  const relativePath = relative(root, path);
  return (
    relativePath === "" ||
    (relativePath !== ".." && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath))
  );
};

/** The entry itself, with only its directory resolved: a link keeps its own place. */
const entryPath = (path: string): string => {
  const absolute = resolve(path);
  return join(realPath(dirname(absolute)), basename(absolute));
};

const assertOutsideRepository = (path: string, repositoryRoot: string): void => {
  const root = realPath(repositoryRoot);
  if (isInside(root, entryPath(path)) || isInside(root, realPath(path))) {
    // The path may itself contain a private name, so the message names only its source.
    throw new Error(
      `private identifiers list must be outside the repository; check ${PRIVATE_IDENTIFIERS_ENV}`,
    );
  }
};

export const resolvePrivateIdentifiersPath = (
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  repositoryRoot: string = REPOSITORY_ROOT,
): string => {
  const configured = env[PRIVATE_IDENTIFIERS_ENV];
  const selected =
    configured === undefined || configured.trim() === "" ? join(home, ...DEFAULT_PATH) : configured;
  assertOutsideRepository(selected, repositoryRoot);
  return existsSync(selected) ? realpathSync(selected) : selected;
};

const parseJson = (raw: string, source: string): unknown => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed;
  } catch {
    throw new TypeError(`${source}: invalid JSON`);
  }
};

const parseEntry = (value: unknown, index: number, source: string): string => {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${source}: item ${String(index + 1)} must be a non-empty string`);
  }
  return value.toLowerCase();
};

export type PrivateIdentifiersState =
  | { readonly status: "missing"; readonly path: string }
  | { readonly status: "ready"; readonly path: string; readonly names: readonly string[] };

/** Pure list read: undefined content is a missing file, broken content throws. */
export const parsePrivateIdentifiers = (
  path: string,
  raw: string | undefined,
): PrivateIdentifiersState => {
  if (raw === undefined) return { status: "missing", path };
  const parsed = parseJson(raw, path);
  if (!Array.isArray(parsed)) {
    throw new TypeError(`${path}: expected an array of non-empty strings`);
  }
  if (parsed.length === 0) throw new TypeError(`${path}: private identifier list is empty`);
  const names = parsed.map((value: unknown, index) => parseEntry(value, index, path));
  return { status: "ready", path, names };
};

export type PrivateIdentifiersDecision =
  | { readonly status: "ready"; readonly path: string; readonly names: readonly string[] }
  | { readonly status: "skip"; readonly path: string; readonly reason: string };

export const decidePrivateIdentifiers = (
  state: PrivateIdentifiersState,
  required: boolean,
): PrivateIdentifiersDecision => {
  if (state.status === "ready") return state;
  if (required) {
    throw new Error(
      `private identifiers list not found at ${state.path}; ` +
        `${REQUIRE_PRIVATE_IDENTIFIERS_ENV}=1 requires it`,
    );
  }
  return {
    status: "skip",
    path: state.path,
    reason:
      `private identifiers list not found at ${state.path}; ` +
      `set ${PRIVATE_IDENTIFIERS_ENV} to its path or ${REQUIRE_PRIVATE_IDENTIFIERS_ENV}=1 to fail`,
  };
};

/** File-system wrapper around the pure list parser. */
export const readPrivateIdentifiers = (path: string): PrivateIdentifiersState =>
  parsePrivateIdentifiers(path, existsSync(path) ? readFileSync(path, "utf8") : undefined);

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

export const formatPrivateIdentifierFinding = (path: string, position: number): string =>
  `private identifier #${String(position)} in ${path}`;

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
