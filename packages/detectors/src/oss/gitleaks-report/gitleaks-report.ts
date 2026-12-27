// Report stage of the gitleaks run: the raw JSON report → normalized
// per-file findings intersected with the tracked set. Split from
// gitleaks.adapter.ts to keep that file under max-lines — the adapter
// owns staging/exec/cleanup, this module owns report semantics.

import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { relative, resolve, sep } from "node:path";

import type { FindingKind, FindingRuleId, ScanDiagnostic } from "@codescan/core";
import { isFindingRuleId } from "@codescan/core";

import { adjacentMarkerMatcher, GITLEAKS_RULE_KIND } from "../gitleaks-run/corp-toml.js";
import { isPathWithinRoot, TREE_DIR } from "../gitleaks-stage/gitleaks-stage.adapter.js";
import { TEXT_DIR } from "../gitleaks-stage/gitleaks-stage-names.js";
import type { StagedPathResolver } from "./gitleaks-report-paths.js";
import { stagedPathResolver } from "./gitleaks-report-paths.js";
import { splitMarkerEntry } from "./marker-entries.js";

/** Raw gitleaks JSON entry (before normalization; Secret/Match are
 * plaintext!).
 * Exported for report-fixture typing; production consumes the
 * normalized GitleaksFileFinding instead. */
export interface GitleaksReportEntry {
  readonly RuleID: string;
  readonly File: string;
  readonly StartLine: number;
  readonly EndLine?: number;
  readonly Secret?: string;
  readonly Match?: string;
  readonly Description?: string;
}

/** A gitleaks finding after intersecting with the tracked set. */
export interface GitleaksFileFinding {
  readonly kind: FindingKind;
  readonly ruleId?: FindingRuleId;
  /** Raw excerpt (Match) — masked during normalizeFinding. */
  readonly excerpt: string;
  readonly startLine: number;
  readonly endLine: number;
  /** Conditional note, absent for a plain file: the entry path inside the
   * archive the finding was found in (`mid.zip!deep/p`). Untrusted text
   * from the archive, bounded; `Finding` has no field for it yet. */
  readonly archiveMember?: string;
}

/** Shape-check the fields the normalization reads — real gitleaks
 * entries always carry RuleID/File/StartLine, so a missing or mistyped
 * one means the report is corrupt: the caller turns the rejection into
 * the parse error, never a silently-clean scan. */
const isReportEntry = (value: unknown): value is GitleaksReportEntry => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.RuleID === "string" &&
    typeof entry.File === "string" &&
    typeof entry.StartLine === "number" &&
    ["Secret", "Match", "Description"].every(
      (key) => entry[key] === undefined || typeof entry[key] === "string",
    ) &&
    (entry.EndLine === undefined || typeof entry.EndLine === "number")
  );
};

const toPosix = (path: string): string => path.replaceAll("\\", "/");

const kindForRule = (ruleId: string): FindingKind =>
  // Own-key lookup: a report rule id like "__proto__" or "constructor"
  // must fall through to the default-secret kind, not an inherited member.
  Object.hasOwn(GITLEAKS_RULE_KIND, ruleId)
    ? GITLEAKS_RULE_KIND[ruleId as keyof typeof GITLEAKS_RULE_KIND]
    : "credential-secret";

const toFileFinding = (
  entry: GitleaksReportEntry,
  archiveMember: string | undefined,
): GitleaksFileFinding => ({
  kind: kindForRule(entry.RuleID),
  ...(isFindingRuleId(entry.RuleID) ? { ruleId: entry.RuleID } : {}),
  // Both corporate rules capture the value without its surrounding punctuation.
  excerpt:
    entry.RuleID === "corp-internal-domain" || entry.RuleID === "corp-confidentiality-marker"
      ? (entry.Secret ?? entry.Match ?? "")
      : (entry.Match ?? entry.Secret ?? ""),
  startLine: entry.StartLine,
  endLine: entry.EndLine ?? entry.StartLine,
  ...(archiveMember === undefined ? {} : { archiveMember }),
});

const scanRelativePath = (scanRoot: string, file: string): string | undefined => {
  const treeRoot = resolve(scanRoot, TREE_DIR);
  const path = resolve(scanRoot, file);
  const staged = [treeRoot, resolve(scanRoot, TEXT_DIR)].some((root) =>
    isPathWithinRoot(root, path),
  );
  if (!staged) return undefined;
  const relativePath = relative(treeRoot, path);
  return sep === "\\" ? toPosix(relativePath) : relativePath;
};

const KIB = 1024;
/** Report size ceiling. The whole file is held as a string and parsed in one
 * go on the main thread, and real reports are far smaller (a finding is a
 * few hundred bytes): a file past 64 MiB is a malfunction, and reading it
 * would stall or exhaust the process instead of failing typed. */
const MAX_REPORT_MIB = 64;
const MAX_REPORT_BYTES = MAX_REPORT_MIB * KIB * KIB;

const finishRead = (buffer: Buffer, total: number, size: number): string => {
  if (total > size) {
    throw new RangeError("gitleaks report grew while being read");
  }
  return buffer.toString("utf8", 0, total);
};

const readAll = (fd: number, buffer: Buffer): number => {
  let total = 0;
  while (total < buffer.length) {
    const count = readSync(fd, buffer, total, buffer.length - total, null);
    if (count === 0) break;
    total += count;
  }
  return total;
};

const readBoundedReport = (reportPath: string): string => {
  const fd = openSync(reportPath, "r");
  try {
    const { size } = fstatSync(fd);
    if (size > MAX_REPORT_BYTES) {
      throw new RangeError("gitleaks report exceeds the size limit");
    }
    // One spare byte proves the file grew past the size seen by fstat.
    const buffer = Buffer.allocUnsafe(size + 1);
    return finishRead(buffer, readAll(fd, buffer), size);
  } finally {
    closeSync(fd);
  }
};

/** Note for findings dropped because their path matched several staged
 * case/NFC twins; empty when nothing was dropped. */
export const ambiguityNote = (
  count: number,
): { readonly diagnostics?: readonly ScanDiagnostic[] } =>
  count === 0
    ? {}
    : {
        diagnostics: [
          {
            code: "oss-gitleaks-stage-collision",
            message: `${String(count)} gitleaks finding path(s) match several tracked paths that differ only by case/NFC and were not attributed`,
          },
        ],
      };

/** Archive-entry names are attacker-controlled: the note keeps this many
 * characters. */
const MAX_ARCHIVE_MEMBER_CHARS = 256;

const bangCount = (text: string): number => text.split("!").length - 1;

/** True for a path with a `..` segment. gitleaks never reports one for a
 * staged file; `a.zip!../../x` is an entry name that normalization would
 * turn into another staged file, so such a path never matches. */
const hasDotDotSegment = (path: string): boolean =>
  path.split(sep === "\\" ? /[/\\]/u : "/").includes("..");

/** gitleaks reports an archive entry as `<archive>!<entry>` (nested:
 * `a.zip!mid.zip!deep/p`). The whole path first, then each cut at a `!`,
 * left to right — the first staged one is the outermost archive. The tail
 * is cut off before any path normalization: an entry named `../..` must not
 * land on another staged file. Only the first `maxCuts` cuts can name a
 * staged file (its own `!` count + the cut itself), so no cut is dropped
 * silently, however many `!` an entry name holds. */
const reportedCandidates = (
  file: string,
  maxCuts: number,
): { readonly head: string; readonly member?: string }[] => [
  { head: file },
  ...[...file.matchAll(/!/gu)].slice(0, maxCuts).map(({ index }) => ({
    head: file.slice(0, index),
    member: file.slice(index + 1, index + 1 + MAX_ARCHIVE_MEMBER_CHARS),
  })),
];

/** Safe cut count for `reportedCandidates` over the whole staged set. */
export const reportedCutLimit = (stagedPaths: ReadonlySet<string>, scanRoot: string): number =>
  // reduce, not a spread: one argument per staged path overflows the stack.
  [...stagedPaths].reduce((most, path) => Math.max(most, bangCount(path)), 0) +
  bangCount(scanRoot) +
  1;

export interface ReportedMatch {
  readonly reported: string;
  readonly member: string | undefined;
  readonly path: string | undefined;
  readonly ambiguous: boolean;
}

export interface ReportedMatchesInput {
  readonly file: string;
  readonly scanRoot: string;
  readonly resolveStaged: StagedPathResolver;
  readonly maxCuts: number;
}

/** Every staged reading of a reported path: the whole path, then each cut
 * at a `!` left to right, rejecting `..` segments. */
export const reportedMatches = ({
  file,
  scanRoot,
  resolveStaged,
  maxCuts,
}: ReportedMatchesInput): readonly ReportedMatch[] =>
  reportedCandidates(file, maxCuts)
    .map(({ head, member }) => {
      const reported = hasDotDotSegment(head) ? "" : (scanRelativePath(scanRoot, head) ?? "");
      return { reported, member, ...resolveStaged(reported) };
    })
    .filter(({ path, ambiguous: isAmbiguous }) => path !== undefined || isAmbiguous);

/** The report path rule: the first staged reading, the outermost archive. */
const matchReportedPath = (input: ReportedMatchesInput): ReportedMatch | undefined =>
  reportedMatches(input).at(0);

export interface ParseReportInput {
  readonly reportPath: string;
  readonly scanRoot: string;
  readonly stagedPaths: ReadonlySet<string>;
  readonly trackedOf?: ReadonlyMap<string, string>;
  readonly markers?: readonly string[];
}

export interface ParsedReport {
  readonly byFile: ReadonlyMap<string, GitleaksFileFinding[]>;
  readonly ambiguous: readonly string[];
}

/** report.json → findings per repo-relative path. Throws on unreadable,
 * oversized, non-JSON, or malformed-entry input — the caller types all of
 * it as oss-gitleaks-report-parse. Reported paths that match several staged
 * case/NFC twins are collected in `ambiguous` and their findings dropped.
 * `stagedPaths` are the names under the scan tree; `trackedOf` maps a renamed
 * staged name back to its tracked path (default: the same name). */
const reportEntries = (parsed: readonly unknown[]): readonly GitleaksReportEntry[] =>
  parsed.map((entry: unknown): GitleaksReportEntry => {
    if (!isReportEntry(entry)) {
      throw new TypeError("gitleaks report entry has unexpected shape");
    }
    return entry;
  });

interface PlacedEntry {
  readonly entry: GitleaksReportEntry;
  readonly hit: ReportedMatch | undefined;
}

interface PlacedFinding {
  readonly entry: GitleaksReportEntry;
  readonly hit: ReportedMatch;
  readonly file: string;
}

const locatedFindings = (
  placed: readonly PlacedEntry[],
  trackedOf: ReadonlyMap<string, string>,
): readonly PlacedFinding[] =>
  placed.flatMap(({ entry, hit }) => {
    if (hit?.path === undefined) {
      return [];
    }
    const path = hit.path;
    return [{ entry, hit, file: trackedOf.get(path) ?? path }];
  });

const byFileOf = (
  placed: readonly PlacedEntry[],
  trackedOf: ReadonlyMap<string, string>,
): Map<string, GitleaksFileFinding[]> => {
  const grouped = Map.groupBy(locatedFindings(placed, trackedOf), (item) => item.file);
  return new Map(
    [...grouped.entries()].map(
      ([file, items]) =>
        [file, items.map(({ entry, hit }) => toFileFinding(entry, hit.member))] as const,
    ),
  );
};

export const parseReportDetailed = ({
  reportPath,
  scanRoot,
  stagedPaths,
  trackedOf = new Map(),
  markers = [],
}: ParseReportInput): ParsedReport => {
  const parsed: unknown = JSON.parse(readBoundedReport(reportPath));
  if (!Array.isArray(parsed)) {
    throw new TypeError("gitleaks report is not an array");
  }
  const resolveStaged = stagedPathResolver(stagedPaths);
  const maxCuts = reportedCutLimit(stagedPaths, scanRoot);
  const matcher = adjacentMarkerMatcher(markers);
  const placed = reportEntries(parsed)
    .flatMap((entry) => splitMarkerEntry(entry, matcher))
    .map((entry) => ({
      entry,
      hit: matchReportedPath({ file: entry.File, scanRoot, resolveStaged, maxCuts }),
    }));
  return {
    byFile: byFileOf(placed, trackedOf),
    ambiguous: placed.flatMap(({ hit }) => (hit?.ambiguous === true ? [hit.reported] : [])),
  };
};

/** @testOnly Map-only view of {@link parseReportDetailed} for callers that do not
 * attribute ambiguous paths. */
export const parseReport = (
  reportPath: string,
  scanRoot: string,
  stagedPaths: ReadonlySet<string>,
): Map<string, GitleaksFileFinding[]> =>
  new Map(parseReportDetailed({ reportPath, scanRoot, stagedPaths }).byFile);
