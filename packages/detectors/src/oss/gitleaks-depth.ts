// Archive-depth log stage: gitleaks logs the path of an archive it refused
// to open past `--max-archive-depth`. The log is untrusted text, but its
// path still has to identify the staged archive whose content was skipped
// so that file can be reported incomplete instead of clean. Parsing and
// mapping live here, away from the process runner and the report parser.

import {
  reportedCutLimit,
  reportedMatches,
  stagedPathResolver,
} from "./gitleaks-report.js";
import { isArchiveName } from "./gitleaks-stage-names.js";

/** gitleaks' stderr line for an archive beyond the depth. */
const DEPTH_EXCEEDED_MARK = "skipping archive: exceeds max archive depth";

const ANSI = /\u001B\[[\d;]*m/gu;

/** Removes the ANSI colours gitleaks may put around log fields. */
export const stripAnsi = (text: string): string => text.replaceAll(ANSI, "");

export interface DepthSkip {
  /** Paths as logged (relative to the scan root), still untrusted. */
  readonly paths: readonly string[];
  /** At least one depth line had no parseable path. */
  readonly unparsable: boolean;
}

const PATH_FIELD = /(?:^|\s)path=(.*)$/u;

/** Decodes a quoted field. Only the two escapes an ordinary name needs are
 * read; any other (a control or non-printable character) leaves the line
 * unparsable, which fails closed. */
const decodeQuoted = (raw: string): string | undefined =>
  /^"(?:[^"\\]|\\["\\])*"$/u.test(raw)
    ? raw.slice(1, -1).replaceAll(/\\(["\\])/gu, "$1")
    : undefined;

/** The path field of one depth line, or undefined when it is missing or
 * malformed. */
const loggedPath = (line: string): string | undefined => {
  const match = PATH_FIELD.exec(line);
  const raw = match?.[1]?.trim() ?? "";
  if (raw === "") return undefined;
  if (!raw.startsWith('"')) {
    return /[\s"]/u.test(raw) ? undefined : raw;
  }
  const decoded = decodeQuoted(raw);
  return decoded === undefined || decoded === "" ? undefined : decoded;
};

/** Depth lines from a log; ANSI colours are removed before parsing. */
export const parseDepthSkipped = (plainLog: string): DepthSkip | undefined => {
  const lines = stripAnsi(plainLog)
    .split(/\r?\n/u)
    .filter((line) => line.includes(DEPTH_EXCEEDED_MARK));
  if (lines.length === 0) return undefined;
  const paths: string[] = [];
  let unparsable = false;
  for (const line of lines) {
    const path = loggedPath(line);
    if (path === undefined) unparsable = true;
    else paths.push(path);
  }
  return { paths, unparsable };
};

const stagedArchives = (
  stagedPaths: ReadonlySet<string>,
  trackedOf: ReadonlyMap<string, string>,
): ReadonlySet<string> => {
  const archives = new Set<string>();
  for (const path of stagedPaths) {
    if (isArchiveName(path)) {
      archives.add(trackedOf.get(path) ?? path);
    }
  }
  return archives;
};

/** The tracked paths one depth line can mean. The log cannot tell a "!" in
 * a file name from the archive separator, so every staged reading with an
 * archive name counts. A line without one, or with an ambiguous reading,
 * fails closed with every archive. */
const namedByLine = (
  matches: ReturnType<typeof reportedMatches>,
  all: ReadonlySet<string>,
  trackedOf: ReadonlyMap<string, string>,
): readonly string[] => {
  const named = matches.flatMap(({ path }) =>
    path === undefined ? [] : [path],
  );
  const archives = named.filter((path) => isArchiveName(path));
  const unsure =
    archives.length === 0 || matches.some(({ ambiguous }) => ambiguous);
  return [
    ...(archives.length === 0 ? named : archives).map(
      (path) => trackedOf.get(path) ?? path,
    ),
    ...(unsure ? all : []),
  ];
};

/** Tracked paths that the depth lines leave partly unscanned. */
export const incompleteArchivesFromDepth = (
  depth: DepthSkip,
  scanRoot: string,
  stagedPaths: ReadonlySet<string>,
  trackedOf: ReadonlyMap<string, string> = new Map(),
): ReadonlySet<string> => {
  const all = stagedArchives(stagedPaths, trackedOf);
  if (depth.unparsable) return all;
  const resolveStaged = stagedPathResolver(stagedPaths);
  const maxCuts = reportedCutLimit(stagedPaths, scanRoot);
  const incomplete = new Set<string>();
  for (const path of depth.paths) {
    const matches = reportedMatches(path, scanRoot, resolveStaged, maxCuts);
    for (const named of namedByLine(matches, all, trackedOf)) {
      incomplete.add(named);
    }
  }
  return incomplete;
};
