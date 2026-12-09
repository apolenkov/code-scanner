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
/** gitleaks' log level for a part of the input it could not process. */
const ERR_LINE = /(?:^|\s)ERR(?:\s|$)/u;
const COPY_FAILED_MARK = "could not copy archive file";

const ANSI = /\u001B\[[\d;]*m/gu;

/** Removes the ANSI colours gitleaks may put around log fields. */
export const stripAnsi = (text: string): string => text.replaceAll(ANSI, "");

export interface LogSkip {
  /** Paths as logged (relative to the scan root), still untrusted. */
  readonly paths: readonly string[];
  /** At least one line had no parseable path. */
  readonly unparsable: boolean;
}

/** Depth lines: an archive gitleaks refused to open past the limit. */
export type DepthSkip = LogSkip;

/** ERR lines: a part of the input gitleaks could not process. */
export interface ErrSkip extends LogSkip {
  /** At least one line was `could not copy archive file` (size limit). */
  readonly copyFailed: boolean;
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

const skippedLines = (
  plainLog: string,
  matches: (line: string) => boolean,
): LogSkip | undefined => {
  const lines = stripAnsi(plainLog)
    .split(/\r?\n/u)
    .filter((line) => matches(line));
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

/** Depth lines from a log; ANSI colours are removed before parsing. */
export const parseDepthSkipped = (plainLog: string): DepthSkip | undefined =>
  skippedLines(plainLog, (line) => line.includes(DEPTH_EXCEEDED_MARK));

/** ERR lines from a log — every one means some input was left unscanned. */
export const parseErrSkipped = (plainLog: string): ErrSkip | undefined => {
  const lines = stripAnsi(plainLog)
    .split(/\r?\n/u)
    .filter((line) => ERR_LINE.test(line));
  if (lines.length === 0) return undefined;
  const paths: string[] = [];
  let unparsable = false;
  for (const line of lines) {
    const path = loggedPath(line);
    if (path === undefined) unparsable = true;
    else paths.push(path);
  }
  return {
    paths,
    unparsable,
    copyFailed: lines.some((line) => line.includes(COPY_FAILED_MARK)),
  };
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

/** Every staged path, for an ERR line that cannot be attributed. */
const allStaged = (
  stagedPaths: ReadonlySet<string>,
  trackedOf: ReadonlyMap<string, string>,
): ReadonlySet<string> =>
  new Set([...stagedPaths].map((path) => trackedOf.get(path) ?? path));

/** Tracked paths an unattributed ERR line can mean: every archive (the
 * known ERR classes are archive copies), or every staged file when the run
 * had no archive at all. */
const errFallback = (
  stagedPaths: ReadonlySet<string>,
  trackedOf: ReadonlyMap<string, string>,
): ReadonlySet<string> => {
  const archives = stagedArchives(stagedPaths, trackedOf);
  return archives.size === 0 ? allStaged(stagedPaths, trackedOf) : archives;
};

/** Tracked paths that ERR lines leave partly unscanned. A line that names a
 * staged path blames exactly that path (an archive entry `a.zip!x` names
 * its outer archive); a line that names nothing, is ambiguous, or cannot be
 * mapped fails closed over the run's archives. */
export const incompletePathsFromErr = (
  err: ErrSkip,
  scanRoot: string,
  stagedPaths: ReadonlySet<string>,
  trackedOf: ReadonlyMap<string, string> = new Map(),
): ReadonlySet<string> => {
  const incomplete = new Set<string>();
  const unknown = (): void => {
    for (const path of errFallback(stagedPaths, trackedOf)) {
      incomplete.add(path);
    }
  };
  if (err.unparsable) unknown();
  const resolveStaged = stagedPathResolver(stagedPaths);
  const maxCuts = reportedCutLimit(stagedPaths, scanRoot);
  for (const path of err.paths) {
    const matches = reportedMatches(path, scanRoot, resolveStaged, maxCuts);
    const named = matches.flatMap(({ path: matched }) =>
      matched === undefined ? [] : [matched],
    );
    if (named.length === 0 || matches.some(({ ambiguous }) => ambiguous)) {
      unknown();
      continue;
    }
    for (const matched of named) {
      incomplete.add(trackedOf.get(matched) ?? matched);
    }
  }
  return incomplete;
};
