// Private identifier list lookup, validation and matching for the stop-list
// gate. The list is local state outside the repository: an explicit path in
// CODESCAN_PRIVATE_IDENTIFIERS or ~/.config/code-scanner/private-identifiers.json.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const PRIVATE_IDENTIFIERS_ENV = "CODESCAN_PRIVATE_IDENTIFIERS";
export const REQUIRE_PRIVATE_IDENTIFIERS_ENV = "CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS";
const DEFAULT_PATH = [".config", "code-scanner", "private-identifiers.json"] as const;

export const resolvePrivateIdentifiersPath = (
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string => {
  const configured = env[PRIVATE_IDENTIFIERS_ENV];
  return configured === undefined || configured.trim() === ""
    ? join(home, ...DEFAULT_PATH)
    : configured;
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

/** One-based positions in the identifier list that occur in the text. */
export const findPrivateIdentifierPositions = (
  text: string,
  identifiers: readonly string[],
): readonly number[] => {
  const byKey = positionsByKey(identifiers);
  const maxLength = Math.max(0, ...[...byKey.keys()].map((name) => name.length));
  const words = new Set(text.toLowerCase().match(/[a-z0-9]+(?:[-_./ ]+[a-z0-9]+)*/gu) ?? []);
  const positions = new Set([...words].flatMap((word) => matchWord(word, byKey, maxLength)));
  return [...positions].toSorted((left, right) => left - right);
};

export const formatPrivateIdentifierFinding = (path: string, position: number): string =>
  `private identifier #${String(position)} in ${path}`;
