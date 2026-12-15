// Excerpt/entity position verification for custom detectors (spec
// detector-custom). Two semantics, one toolbox:
//
// - command transport (pi-analog): a claimed excerpt MUST occur verbatim —
//   on the claimed line (±1, corrected to the real line) or anywhere in
//   the file when no line was claimed. Miss → the finding is dropped and
//   reported via diagnostics (custom-excerpt-dropped), the file stays ok.
// - http transport (agw-analog): an entity `original` is real detection
//   signal, so it is never silently dropped — verbatim position →
//   normalized whitespace match → degraded file-level (confidence low).

import type { FindingSpan } from "@codescan/core";

export type MatchQuality = "verbatim" | "normalized" | "degraded";

export interface LocatedExcerpt {
  /** 0-based char offset in the file text; undefined → file-level. */
  readonly offset: number | undefined;
  /** Matched length in the source (≥ original for normalized matches). */
  readonly length: number;
  readonly matchQuality: MatchQuality;
}

const LINE_DRIFT = 1;

/** 0-based offsets where each line starts. */
export const lineStartOffsets = (text: string): readonly number[] => [
  0,
  ...[...text.matchAll(/\n/g)].map((match) => match.index + 1),
];

/** 1-based line containing the char offset. */
const lineAt = (starts: readonly number[], offset: number): number =>
  starts.findLastIndex((start) => start <= offset) + 1;

const escapeRegExp = (literal: string): string =>
  literal.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** All verbatim occurrence offsets (no regex — needle is a literal). */
const offsetsOf = (haystack: string, needle: string): readonly number[] => {
  if (needle.length === 0) {
    return [];
  }
  const pattern = new RegExp(`(?=${escapeRegExp(needle)})`, "g");
  return [...haystack.matchAll(pattern)].map((found) => found.index);
};

/** Whitespace-collapsed match: needle tokens joined as \s+ — exec returns
 * the real UTF-16 offset and matched length (as agw-position). */
const normalizedMatch = (
  source: string,
  needle: string,
): { offset: number; length: number } | undefined => {
  const tokens = needle.split(/\s+/).filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return undefined;
  }
  const pattern = new RegExp(tokens.map(escapeRegExp).join(String.raw`\s+`));
  const found = pattern.exec(source);
  return found === null ? undefined : { offset: found.index, length: found[0].length };
};

/** Char range → 1-based inclusive line span. */
export const spanFor = (
  starts: readonly number[],
  offset: number,
  length: number,
): FindingSpan => ({
  startLine: lineAt(starts, offset),
  endLine: lineAt(starts, offset + Math.max(0, length - 1)),
});

const excerptOnLine = (excerpt: string, lines: readonly string[], line: number): boolean =>
  lines[line - 1]?.includes(excerpt) ?? false;

/**
 * Command-transport verification: a claimed line pins the excerpt to
 * line ±LINE_DRIFT (the span is corrected to the actual match); a missing
 * line lets the excerpt land anywhere in the file. Undefined — excerpt is
 * not verbatim anywhere it was allowed to be → caller drops + diagnostic.
 */
export const verifyCommandExcerpt = (
  excerpt: string,
  claimedLine: number | undefined,
  text: string,
): { readonly span: FindingSpan } | undefined => {
  if (claimedLine !== undefined) {
    const lines = text.split("\n");
    const hit = [claimedLine, claimedLine - 1, claimedLine + LINE_DRIFT].find((line) =>
      excerptOnLine(excerpt, lines, line),
    );
    return hit === undefined ? undefined : { span: { startLine: hit, endLine: hit } };
  }
  const offset = text.indexOf(excerpt);
  if (offset === -1) {
    return undefined;
  }
  return { span: spanFor(lineStartOffsets(text), offset, excerpt.length) };
};

interface VerifiedRange {
  readonly original: string;
  readonly start: number | undefined;
  readonly end: number | undefined;
  readonly text: string;
}

/** The service-provided start offset — only when the slice equals
 * `original` (untrusted wire data is verified, not believed). */
const verifiedRangeStart = ({ original, start, end, text }: VerifiedRange): number | undefined =>
  start !== undefined &&
  end !== undefined &&
  Number.isInteger(start) &&
  Number.isInteger(end) &&
  start >= 0 &&
  end > start &&
  text.slice(start, end) === original
    ? start
    : undefined;

export type ConsumedOffsets = ReadonlyMap<string, ReadonlySet<number>>;

const reserveOffset = (
  consumed: ConsumedOffsets,
  original: string,
  offset: number,
): ConsumedOffsets => {
  const reserved = consumed.get(original) ?? new Set<number>();
  return new Map([...consumed.entries(), [original, new Set([...reserved, offset])]]);
};

interface ClaimResult {
  readonly located: LocatedExcerpt | undefined;
  readonly consumed: ConsumedOffsets;
}

/** Verbatim occurrences claimed in order per `original` — the consumed
 * map reserves offsets, so a repeated entity lands on the next occurrence. */
const claimVerbatim = (original: string, text: string, consumed: ConsumedOffsets): ClaimResult => {
  const offsets = offsetsOf(text, original);
  if (offsets.length === 0) {
    return { located: undefined, consumed };
  }
  const reserved = consumed.get(original) ?? new Set<number>();
  const offset = offsets.find((candidate) => !reserved.has(candidate)) ?? offsets.at(-1) ?? 0;
  return {
    located: { offset, length: original.length, matchQuality: "verbatim" },
    consumed: reserveOffset(consumed, original, offset),
  };
};

interface LocateHttpRequest {
  readonly entity: {
    readonly original: string;
    readonly start?: number;
    readonly end?: number;
  };
  readonly text: string;
  readonly consumed: ConsumedOffsets;
}

export interface LocatedEntity {
  readonly located: LocatedExcerpt;
  readonly consumed: ConsumedOffsets;
}

const verifiedLocation = ({
  entity,
  text,
  consumed,
}: LocateHttpRequest): LocatedEntity | undefined => {
  const claimedStart = verifiedRangeStart({
    original: entity.original,
    start: entity.start,
    end: entity.end,
    text,
  });
  if (claimedStart === undefined) {
    return undefined;
  }
  return {
    located: {
      offset: claimedStart,
      length: entity.original.length,
      matchQuality: "verbatim",
    },
    consumed: reserveOffset(consumed, entity.original, claimedStart),
  };
};

const fallbackLocation = ({ entity, text, consumed }: LocateHttpRequest): LocatedEntity => {
  const verbatim = claimVerbatim(entity.original, text, consumed);
  if (verbatim.located !== undefined) {
    return { located: verbatim.located, consumed: verbatim.consumed };
  }
  const normalized = normalizedMatch(text, entity.original);
  if (normalized !== undefined) {
    return { located: { ...normalized, matchQuality: "normalized" }, consumed };
  }
  return {
    located: {
      offset: undefined,
      length: entity.original.length,
      matchQuality: "degraded",
    },
    consumed,
  };
};

/**
 * Http-transport position recovery for one entity: a verified start/end
 * first; otherwise verbatim occurrences are claimed in order per
 * `original` (the consumed map reserves offsets — a repeated entity lands on
 * the next occurrence); then the normalized whitespace match; finally
 * degraded file-level. Never undefined — an entity is signal, the
 * position is what degrades.
 */
export const locateHttpEntity = (request: LocateHttpRequest): LocatedEntity =>
  verifiedLocation(request) ?? fallbackLocation(request);
