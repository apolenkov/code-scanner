// Archive-depth log stage: gitleaks logs the path of an archive it refused
// to open past `--max-archive-depth`. The log is untrusted text, but its
// path still has to identify the staged archive whose content was skipped
// so that file can be reported incomplete instead of clean. Parsing and
// mapping live here, away from the process runner and the report parser.

import { reportedCutLimit, reportedMatches } from "../gitleaks-report/gitleaks-report.js";
import { stagedPathResolver } from "../gitleaks-report/gitleaks-report-paths.js";
import { isArchiveName } from "../gitleaks-stage/gitleaks-stage-names.js";

/** gitleaks' stderr line for an archive beyond the depth. */
const DEPTH_EXCEEDED_MARK = "skipping archive: exceeds max archive depth";
/** gitleaks' log level for a part of the input it could not process. */
const ERR_LINE = /(?:^|\s)ERR(?:\s|$)/u;
const COPY_FAILED_MARK = "could not copy archive file";

const ANSI = new RegExp(String.raw`\x1B\[[\d;]*m`, "gu");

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

const parseLines = (lines: readonly string[]): LogSkip => {
  const paths = lines.flatMap((line) => {
    const path = loggedPath(line);
    return path === undefined ? [] : [path];
  });
  return { paths, unparsable: paths.length !== lines.length };
};

const skippedLines = (
  plainLog: string,
  matches: (line: string) => boolean,
): LogSkip | undefined => {
  const lines = stripAnsi(plainLog)
    .split(/\r?\n/u)
    .filter((line) => matches(line));
  return lines.length === 0 ? undefined : parseLines(lines);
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
  return {
    ...parseLines(lines),
    copyFailed: lines.some((line) => line.includes(COPY_FAILED_MARK)),
  };
};

const stagedArchives = (
  stagedPaths: ReadonlySet<string>,
  trackedOf: ReadonlyMap<string, string>,
): ReadonlySet<string> =>
  new Set([...stagedPaths].filter(isArchiveName).map((path) => trackedOf.get(path) ?? path));

/** The tracked paths one depth line can mean. The log cannot tell a "!" in
 * a file name from the archive separator, so every staged reading with an
 * archive name counts. A line without one, or with an ambiguous reading,
 * fails closed with every archive. */
const namedByLine = (
  matches: ReturnType<typeof reportedMatches>,
  all: ReadonlySet<string>,
  trackedOf: ReadonlyMap<string, string>,
): readonly string[] => {
  const named = matches.flatMap(({ path }) => (path === undefined ? [] : [path]));
  const archives = named.filter((path) => isArchiveName(path));
  const unsure = archives.length === 0 || matches.some(({ ambiguous }) => ambiguous);
  return [
    ...(archives.length === 0 ? named : archives).map((path) => trackedOf.get(path) ?? path),
    ...(unsure ? all : []),
  ];
};

export interface IncompleteFromDepthInput {
  readonly depth: DepthSkip;
  readonly scanRoot: string;
  readonly stagedPaths: ReadonlySet<string>;
  readonly trackedOf?: ReadonlyMap<string, string>;
}

/** Tracked paths that the depth lines leave partly unscanned. */
export const incompleteArchivesFromDepth = ({
  depth,
  scanRoot,
  stagedPaths,
  trackedOf = new Map(),
}: IncompleteFromDepthInput): ReadonlySet<string> => {
  const all = stagedArchives(stagedPaths, trackedOf);
  if (depth.unparsable) return all;
  const resolveStaged = stagedPathResolver(stagedPaths);
  const maxCuts = reportedCutLimit(stagedPaths, scanRoot);
  return new Set(
    depth.paths.flatMap((path) =>
      namedByLine(
        reportedMatches({ file: path, scanRoot, resolveStaged, maxCuts }),
        all,
        trackedOf,
      ),
    ),
  );
};

/** Every staged path, for an ERR line that cannot be attributed. */
const allStaged = (
  stagedPaths: ReadonlySet<string>,
  trackedOf: ReadonlyMap<string, string>,
): ReadonlySet<string> => new Set([...stagedPaths].map((path) => trackedOf.get(path) ?? path));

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

export interface IncompleteFromErrInput {
  readonly err: ErrSkip;
  readonly scanRoot: string;
  readonly stagedPaths: ReadonlySet<string>;
  readonly trackedOf?: ReadonlyMap<string, string>;
}

/** Tracked paths that ERR lines leave partly unscanned. A line that names a
 * staged path blames exactly that path (an archive entry `a.zip!x` names
 * its outer archive); a line that names nothing, is ambiguous, or cannot be
 * mapped fails closed over the run's archives. */
export const incompletePathsFromErr = ({
  err,
  scanRoot,
  stagedPaths,
  trackedOf = new Map(),
}: IncompleteFromErrInput): ReadonlySet<string> => {
  const resolveStaged = stagedPathResolver(stagedPaths);
  const maxCuts = reportedCutLimit(stagedPaths, scanRoot);
  const fallback = (): readonly string[] => [...errFallback(stagedPaths, trackedOf)];
  const named = err.paths.flatMap((path) => {
    const matches = reportedMatches({ file: path, scanRoot, resolveStaged, maxCuts });
    const matched = matches.flatMap(({ path: hit }) => (hit === undefined ? [] : [hit]));
    if (matched.length === 0 || matches.some(({ ambiguous }) => ambiguous)) {
      return fallback();
    }
    return matched.map((hit) => trackedOf.get(hit) ?? hit);
  });
  return new Set([...(err.unparsable ? fallback() : []), ...named]);
};
