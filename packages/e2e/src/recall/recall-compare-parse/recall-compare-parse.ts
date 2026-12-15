// Readers of the bare scanners' reports for the comparison with the `oss`
// stream (OpenSpec change scanner-comparison, capability recall-corpus). The
// bare tools know no finding kinds: every finding they report is a
// `credential-secret`. A finding without a line is kept without a span, so the
// metrics count it as "unlocated" instead of hiding it.

import type { FindingKind } from "@codescan/core";

import type { ObservedFinding } from "./recall-match.js";

const BARE_KIND: FindingKind = "credential-secret";

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const child = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);

const lineOf = (value: unknown): number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : 0;

/** gitleaks names a file inside an archive `outer.zip!inner/path`. The corpus
 * labels the archive file itself, so a member counts for its archive. The
 * extensions are the ones gitleaks unpacks (archive and compression formats)
 * plus the zip containers the `oss` stream renames (docx, xlsx, pptx, jar,
 * war). */
const ARCHIVE_EXTENSIONS: ReadonlySet<string> = new Set([
  "zip",
  "docx",
  "xlsx",
  "pptx",
  "jar",
  "war",
  "tar",
  "tgz",
  "gz",
  "bz2",
  "tbz",
  "tbz2",
  "xz",
  "txz",
  "7z",
  "zst",
  "tzst",
  "br",
  "lz4",
  "lz",
  "sz",
  "zz",
  "rar",
]);

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
};

/** The outermost archive of `outer.zip!inner.zip!file`, or undefined when
 * no part before a `!` ends in an archive extension. */
const archiveOf = (path: string): string | undefined =>
  [...path.matchAll(/!/gu)]
    .map((bang) => path.slice(0, bang.index))
    .find((head) => ARCHIVE_EXTENSIONS.has(extensionOf(head)));

/** Corpus-relative POSIX path: strips the scanned root, a leading `./` and
 * the member part of an archive path. */
const relativePath = (raw: string, root: string): string => {
  const unix = raw.replaceAll("\\", "/");
  const base = root.replaceAll("\\", "/");
  const prefix = base.endsWith("/") ? base : `${base}/`;
  const inside = unix.startsWith(prefix) ? unix.slice(prefix.length) : unix;
  const local = inside.startsWith("./") ? inside.slice(2) : inside;
  return archiveOf(local) ?? local;
};

interface ObservedInput {
  readonly path: string;
  readonly detector: string;
  readonly startLine: number;
  readonly endLine: number;
}

const observed = ({ path, detector, startLine, endLine }: ObservedInput): ObservedFinding => ({
  kind: BARE_KIND,
  paths: [path],
  detectors: [detector],
  ...(startLine === 0 ? {} : { span: { startLine, endLine: Math.max(startLine, endLine) } }),
});

/** `gitleaks dir --report-format json`: an array of rows with `File`,
 * `StartLine` and `EndLine`. An empty report file means no leaks. */
export const parseGitleaksReport = (
  json: string,
  root: string,
  detector: string,
): readonly ObservedFinding[] => {
  if (json.trim() === "") return [];
  const rows: unknown = JSON.parse(json);
  if (!Array.isArray(rows)) throw new TypeError("gitleaks report: not an array");
  return rows.flatMap((row: unknown) => {
    const file = child(row, "File");
    if (typeof file !== "string") return [];
    const start = lineOf(child(row, "StartLine"));
    const end = lineOf(child(row, "EndLine"));
    return [observed({ path: relativePath(file, root), detector, startLine: start, endLine: end })];
  });
};

const parseLine = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

/** `trufflehog filesystem --json`: one JSON object per line; log lines and
 * rows of other sources are skipped. The line is the only position it gives. */
export const parseTrufflehogReport = (
  jsonl: string,
  root: string,
  detector: string,
): readonly ObservedFinding[] =>
  jsonl.split("\n").flatMap((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return [];
    const where = child(child(child(parseLine(trimmed), "SourceMetadata"), "Data"), "Filesystem");
    const file = child(where, "file");
    if (typeof file !== "string") return [];
    const start = lineOf(child(where, "line"));
    return [
      observed({ path: relativePath(file, root), detector, startLine: start, endLine: start }),
    ];
  });
