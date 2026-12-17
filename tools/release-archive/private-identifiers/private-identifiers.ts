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

export interface PrivateIdentifiersLocation {
  readonly path: string;
  readonly explicit: boolean;
}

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

export const resolvePrivateIdentifiersLocation = (
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  repositoryRoot: string = REPOSITORY_ROOT,
): PrivateIdentifiersLocation => {
  const configured = env[PRIVATE_IDENTIFIERS_ENV];
  const explicit = configured !== undefined && configured.trim() !== "";
  const selected = explicit ? configured : join(home, ...DEFAULT_PATH);
  assertOutsideRepository(selected, repositoryRoot);
  const path = existsSync(selected) ? realpathSync(selected) : selected;
  return { path, explicit };
};

export const resolvePrivateIdentifiersPath = (
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  repositoryRoot: string = REPOSITORY_ROOT,
): string => resolvePrivateIdentifiersLocation(env, home, repositoryRoot).path;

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
  | { readonly status: "missing"; readonly path: string; readonly explicit?: boolean }
  | { readonly status: "ready"; readonly path: string; readonly names: readonly string[] };

const parseList = (raw: string, path: string): readonly string[] => {
  if (raw.trim() === "") throw new TypeError(`${path}: private identifier list is empty`);
  const parsed = parseJson(raw, path);
  if (!Array.isArray(parsed)) {
    throw new TypeError(`${path}: expected an array of non-empty strings`);
  }
  if (parsed.length === 0) throw new TypeError(`${path}: private identifier list is empty`);
  return parsed.map((value: unknown, index) => parseEntry(value, index, path));
};

/** Pure list read: undefined content is a missing file, broken content throws. */
export const parsePrivateIdentifiers = (
  path: string,
  raw: string | undefined,
  explicit = false,
): PrivateIdentifiersState => {
  if (raw === undefined) {
    return explicit ? { status: "missing", path, explicit: true } : { status: "missing", path };
  }
  return { status: "ready", path, names: parseList(raw, path) };
};

export type PrivateIdentifiersDecision =
  | { readonly status: "ready"; readonly path: string; readonly names: readonly string[] }
  | { readonly status: "skip"; readonly path: string; readonly reason: string };

const missingListError = (
  state: Extract<PrivateIdentifiersState, { status: "missing" }>,
): Error => {
  if (state.explicit === true) {
    return new Error(
      `private identifiers list not found at ${state.path}; ` +
        `${PRIVATE_IDENTIFIERS_ENV} points to a missing file`,
    );
  }
  return new Error(
    `private identifiers list not found at ${state.path}; ` +
      `${REQUIRE_PRIVATE_IDENTIFIERS_ENV}=1 requires it`,
  );
};

export const decidePrivateIdentifiers = (
  state: PrivateIdentifiersState,
  required: boolean,
): PrivateIdentifiersDecision => {
  if (state.status === "ready") return state;
  if (required || state.explicit === true) throw missingListError(state);
  return {
    status: "skip",
    path: state.path,
    reason:
      `private identifiers list not found at ${state.path}; skipped ` +
      `(set ${PRIVATE_IDENTIFIERS_ENV} to its path or ${REQUIRE_PRIVATE_IDENTIFIERS_ENV}=1 to fail)`,
  };
};

const readListContent = (path: string): string | undefined => {
  if (!existsSync(path)) return undefined;
  try {
    return readFileSync(path, "utf8");
  } catch {
    throw new TypeError(`${path}: private identifier list cannot be read`);
  }
};

/** File-system wrapper around the pure list parser. */
export const readPrivateIdentifiers = (path: string, explicit = false): PrivateIdentifiersState =>
  parsePrivateIdentifiers(path, readListContent(path), explicit);

export {
  findPrivateIdentifierOccurrences,
  findPrivateIdentifierPathFindings,
  findPrivateIdentifierPositions,
  findPrivateIdentifierTextFindings,
  formatPrivateIdentifierFinding,
  type PrivateIdentifierOccurrence,
  redactPrivateIdentifiers,
} from "./identifier-findings.ts";
