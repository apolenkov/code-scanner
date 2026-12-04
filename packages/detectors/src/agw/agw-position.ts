// Entity position recovery (spec detector-remote-agw "position recovery"):
// the mapping carries no offsets → we search for `original` in the source
// text. Order-correspondence: k-th placeholder occurrence in
// anonymizedText ↔ k-th original occurrence in source. Verbatim hits and
// normalized hits (whitespace collapsing, e.g. the mapping folded a
// newline or doubled space) merge in source order capped at the
// placeholder count; an expected entity with no source hit degrades to
// file-level low. A placeholder absent from anonymizedText means the
// entity was never substituted — it contributes no positions at all.
// Nothing is dropped silently.

import type { AgwEntity } from "./agw.client.js";

export interface PositionedEntity {
  readonly entity: AgwEntity;
  /** 0-based char offset in the source (chunk) text; undefined → file-level. */
  readonly offset: number | undefined;
  readonly length: number;
  /** verbatim | normalized | degraded(file-level). */
  readonly matchQuality: "verbatim" | "normalized" | "degraded";
}

const escapeRegExp = (literal: string): string =>
  literal.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** All substring offsets in the text (character-wise, no regex injection). */
const offsetsOf = (haystack: string, needle: string): readonly number[] => {
  if (needle.length === 0) {
    return [];
  }
  const out: number[] = [];
  const found = { index: haystack.indexOf(needle) };
  while (found.index !== -1) {
    out.push(found.index);
    found.index = haystack.indexOf(needle, found.index + 1);
  }
  return out;
};

/** Normalized search: whitespace-separated needle tokens joined as \s+ —
 * every match reports its UTF-16 offset and its real length in the
 * source (the matched whitespace variant, not the needle's). The
 * lookahead keeps each match zero-width so matchAll still tests the
 * positions inside a previous match's span — overlapping occurrences
 * report their own starts instead of being skipped. */
const normalizedOffsets = (
  source: string,
  needle: string,
): readonly { offset: number; length: number }[] => {
  const tokens = needle.split(/\s+/).filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return [];
  }
  const joined = tokens.map(escapeRegExp).join(String.raw`\s+`);
  const pattern = new RegExp(`(?=(${joined}))`, "g");
  return [...source.matchAll(pattern)].map((found) => ({
    offset: found.index,
    length: found[1]?.length ?? 0,
  }));
};

/** All positions one entity occupies in source, in source order:
 * verbatim occurrences plus whitespace-variant (normalized) hits. A
 * normalized hit starting at a verbatim offset is the same occurrence —
 * the exact match wins; overlapping hits at other starts are distinct
 * occurrences and stay. */
const occurrencesOf = (
  source: string,
  entity: AgwEntity,
): readonly {
  readonly offset: number;
  readonly length: number;
  readonly matchQuality: "verbatim" | "normalized";
}[] => {
  const verbatim = offsetsOf(source, entity.original);
  const normalized = normalizedOffsets(source, entity.original).filter(
    (match) => !verbatim.includes(match.offset),
  );
  return [
    ...verbatim.map((offset) => ({
      offset,
      length: entity.original.length,
      matchQuality: "verbatim" as const,
    })),
    ...normalized.map((match) => ({
      offset: match.offset,
      length: match.length,
      matchQuality: "normalized" as const,
    })),
  ].sort((a, b) => a.offset - b.offset);
};

/** The first `wanted` occurrences. `wanted` 0 means the placeholder
 * never appeared — occurrences without a replacement are not findings. */
const positionsOfEntity = (
  source: string,
  entity: AgwEntity,
  wanted: number,
): readonly PositionedEntity[] => {
  if (wanted === 0) {
    return [];
  }
  const merged = occurrencesOf(source, entity).slice(0, wanted);
  if (merged.length === 0) {
    return [
      {
        entity,
        offset: undefined,
        length: entity.original.length,
        matchQuality: "degraded" as const,
      },
    ];
  }
  return merged.map((match) => ({ entity, ...match }));
};

/**
 * Maps each entity to its positions in source via order-correspondence:
 * every placeholder occurrence in anonymizedText corresponds to one
 * occurrence of the original in source, zipped by order. Source
 * occurrences beyond the placeholder count are not findings (AGW did
 * not detect them) — zero placeholder occurrences means the entity was
 * never substituted and yields nothing; an expected entity with no
 * match at all degrades to a file-level position so the finding still
 * surfaces.
 */
export const recoverPositions = (
  source: string,
  anonymizedText: string,
  entities: readonly AgwEntity[],
): readonly PositionedEntity[] =>
  entities.flatMap((entity) =>
    positionsOfEntity(
      source,
      entity,
      offsetsOf(anonymizedText, entity.placeholder).length,
    ),
  );

/**
 * Every source span of an entity whose original occurs more often than
 * its placeholder: order-correspondence then has to guess which
 * occurrences AGW replaced. Within one file that guess is the accepted
 * contract; across packed files it could hand one file's finding to
 * another, so the caller rescans the touched files one by one.
 */
export const ambiguousSpans = (
  source: string,
  anonymizedText: string,
  entities: readonly AgwEntity[],
): readonly { readonly offset: number; readonly length: number }[] =>
  entities.flatMap((entity) => {
    const wanted = offsetsOf(anonymizedText, entity.placeholder).length;
    const found = occurrencesOf(source, entity);
    return wanted > 0 && found.length > wanted ? found : [];
  });
