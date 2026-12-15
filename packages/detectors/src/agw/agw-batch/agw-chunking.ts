// Chunking of large files for AGW (spec "large-file chunking"). The wire
// limit is the length of the JSON `text` field: the service counts code
// points and accepts at most 10000 (verified: 10000 → 202, 10001 → 400).
// Chunks are measured in UTF-16 code units, which never undercount code
// points, so a chunk within AGW_CHUNK_CHARS units always passes.
// Cuts prefer line ends; only a line longer than the limit is split inside,
// at a code point boundary — never between the halves of a surrogate pair.
// Findings on seams are deduplicated during fusion by global line spans.

import { safeEnd, safeStart } from "../../shared/utf16-boundary.js";

export const AGW_CHUNK_CHARS = 10_000;
export const AGW_CHUNK_OVERLAP_CHARS = 1024;

export interface TextChunk {
  /** Chunk text. */
  readonly text: string;
  /** 0-based char offset of the chunk start in the source text (UTF-16). */
  readonly offset: number;
  /** 1-based line number of the chunk start in the source text. */
  readonly startLine: number;
}

export const lineStartOffsets = (text: string): readonly number[] => [
  0,
  ...[...text.matchAll(/\n/g)].map((match) => match.index + 1),
];

export const lineAt = (starts: readonly number[], offset: number): number =>
  starts.findLastIndex((start) => start <= offset) + 1;

/** Where a chunk ends; `midLine` marks a cut inside an over-limit line. */
interface Cut {
  readonly end: number;
  readonly midLine: boolean;
}

interface ChunkConfig {
  readonly text: string;
  readonly chunkChars: number;
  readonly overlapChars: number;
}

/** Cut right after the last "\n" in (floor, limit]; -1 when there is none. */
const cutAfterLastNewline = (config: ChunkConfig, floor: number, limit: number): number => {
  const newline = config.text.lastIndexOf("\n", limit - 1);
  return newline >= floor ? newline + 1 : -1;
};

/** First line start in [from, before); -1 when there is none. */
const firstLineStartIn = (config: ChunkConfig, from: number, before: number): number => {
  if (from <= 0) {
    return 0;
  }
  const newline = config.text.indexOf("\n", from - 1);
  return newline !== -1 && newline + 1 < before ? newline + 1 : -1;
};

/** End of the chunk starting at `start`: after the last line end past the
 * previous chunk, else — an over-limit line — a surrogate-safe cut at the
 * window edge. */
const chunkEnd = (config: ChunkConfig, start: number, previousEnd: number): Cut => {
  const windowEnd = start + config.chunkChars;
  if (windowEnd >= config.text.length) {
    return { end: config.text.length, midLine: false };
  }
  const lineCut = cutAfterLastNewline(config, previousEnd, windowEnd);
  return lineCut === -1
    ? { end: safeEnd(config.text, windowEnd, start), midLine: true }
    : { end: lineCut, midLine: false };
};

/** A line that fits the limit is never split to keep the overlap: after a
 * line-end seam, a chunk that would cut mid-line restarts at the seam. */
const planChunk = (
  config: ChunkConfig,
  start: number,
  previous: Cut,
): { readonly start: number; readonly cut: Cut } => {
  const cut = chunkEnd(config, start, previous.end);
  return cut.midLine && !previous.midLine && start < previous.end
    ? {
        start: previous.end,
        cut: chunkEnd(config, previous.end, previous.end),
      }
    : { start, cut };
};

/** Next chunk start: after a line end — the first line start within the
 * overlap; inside a line — exactly the overlap back, surrogate-safe.
 * Without progress past `start` the next chunk starts at the cut. */
const nextStart = (config: ChunkConfig, start: number, cut: Cut): number => {
  const candidate = cut.midLine
    ? safeStart(config.text, cut.end - config.overlapChars, start)
    : firstLineStartIn(config, cut.end - config.overlapChars, cut.end);
  return candidate > start ? candidate : cut.end;
};

interface ChunkState {
  readonly chunks: readonly TextChunk[];
  readonly start: number;
  readonly previous: Cut;
}

const chunkStep = (
  config: ChunkConfig,
  lineStarts: readonly number[],
  state: ChunkState,
): readonly TextChunk[] => {
  if (state.previous.end >= config.text.length) {
    return state.chunks;
  }
  const plan = planChunk(config, state.start, state.previous);
  if (plan.cut.end <= state.previous.end) {
    // Unreachable while overlapChars < chunkChars - 2. Degenerate options
    // would resend a chunk already covered (or, at a 1-unit limit, stop
    // advancing) — fail loudly instead.
    throw new RangeError("agw chunking did not advance");
  }
  const chunk: TextChunk = {
    text: config.text.slice(plan.start, plan.cut.end),
    offset: plan.start,
    startLine: lineAt(lineStarts, plan.start),
  };
  return chunkStep(config, lineStarts, {
    chunks: [...state.chunks, chunk],
    start: nextStart(config, plan.start, plan.cut),
    previous: plan.cut,
  });
};

/**
 * Splits text into chunks ≤ chunkChars. Each chunk ends on a line end when
 * one fits; only an over-limit line is split inside. The next chunk
 * overlaps the previous tail by ≤ overlapChars — an entity on a seam is
 * visible whole in at least one chunk — and every chunk both starts and
 * ends past its predecessor, so none repeats what was already sent.
 */
export const chunkText = (
  text: string,
  chunkChars: number = AGW_CHUNK_CHARS,
  overlapChars: number = AGW_CHUNK_OVERLAP_CHARS,
): readonly TextChunk[] => {
  if (text.length <= chunkChars) {
    return [{ text, offset: 0, startLine: 1 }];
  }
  return chunkStep({ text, chunkChars, overlapChars }, lineStartOffsets(text), {
    chunks: [],
    start: 0,
    previous: { end: 0, midLine: false },
  });
};
