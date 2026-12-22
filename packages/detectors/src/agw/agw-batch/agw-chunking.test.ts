import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { materializeDemoFixture } from "../../../../../tools/demo/fixture/demo-fixture.js";
import type { TextChunk } from "./agw-chunking.js";
import { AGW_CHUNK_CHARS, AGW_CHUNK_OVERLAP_CHARS, chunkText } from "./agw-chunking.js";

/** Chunks as [start, end) offset pairs — the shape the cases below pin. */
const spans = (chunks: readonly TextChunk[]): readonly number[][] =>
  chunks.map((chunk) => [chunk.offset, chunk.offset + chunk.text.length]);

/** 30 lines of 93 chars: the probe line starts at offset 2 820. */
const SHORT_LINES = Array.from(
  { length: 30 },
  (_, index) => `pre-line-${String(index).padStart(3, "0")} ${"p".repeat(80)}`,
).join("\n");
const TAIL_LINES = ["post-0", "post-1", "post-2", "post-3", "post-4"].join("\n");
const withProbeLine = (line: string): string => `${SHORT_LINES}\n${line}\n${TAIL_LINES}`;

describe("chunkText", () => {
  it("small text — one chunk", () => {
    expect(chunkText("hello")).toEqual([{ text: "hello", offset: 0, startLine: 1 }]);
  });

  it("exactly on the boundary — one chunk", () => {
    const text = "x".repeat(AGW_CHUNK_CHARS);
    expect(chunkText(text)).toHaveLength(1);
  });
});

describe("chunkText: line splitting", () => {
  it("large text is split on lines with overlap", () => {
    const line = "a".repeat(100); // 100 bytes + \n
    const text = Array.from({ length: 400 }, () => line).join("\n");
    const chunks = chunkText(text, 1000, 200);
    expect(chunks.length).toBeGreaterThan(2);
    // each chunk starts on a line boundary
    chunks.forEach((chunk) => {
      expect(chunk.offset === 0 || text[chunk.offset - 1] === "\n").toBe(true);
      expect(chunk.startLine).toBeGreaterThan(0);
    });
    // overlap: adjacent chunks intersect
    const [first, second] = chunks;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(second?.offset ?? 0).toBeLessThan((first?.offset ?? 0) + (first?.text.length ?? 0));
  });
});

describe("chunkText: boundaries and progress", () => {
  it("an entity on a chunk boundary is fully visible (in the overlap)", () => {
    const name = "Иван Петрович Сидоров";
    // One over-limit line: the cut at AGW_CHUNK_CHARS falls inside the
    // name, so only the overlap makes it visible whole again.
    const text = `${"x".repeat(9990)}${name}${"y".repeat(5000)}`;
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(1);
    // the seam really cuts the name — the next chunk is the whole proof
    expect(chunks[0]?.text.includes(name)).toBe(false);
    expect(chunks.some((chunk) => chunk.text.includes(name))).toBe(true);
  });

  it("progress is guaranteed even with microscopic lines", () => {
    const text = "a\n".repeat(20_000);
    const chunks = chunkText(text, 500, 400);
    expect(chunks.length).toBeGreaterThan(1);
    // the walk ends exactly at the text end: no lost tail, no loop
    const last = chunks.at(-1);
    expect((last?.offset ?? -1) + (last?.text.length ?? 0)).toBe(text.length);
  });
});

describe("chunkText: long lines", () => {
  it("splits an over-limit line inside the line with overlapping segments", () => {
    const chunks = chunkText(withProbeLine("L".repeat(25_000)));
    expect(spans(chunks)).toEqual([
      [0, 2820],
      [2820, 12_820],
      [11_796, 21_796],
      [20_772, 27_855],
    ]);
    expect(chunks.map((chunk) => chunk.startLine)).toEqual([1, 31, 31, 31]);
  });
});

describe("chunkText: surrogate pairs and fitting lines", () => {
  it("keeps a pair whole when the cut falls inside it", () => {
    // The emoji occupies units 9 999–10 000: a cut at the limit would
    // separate its halves.
    const chunks = chunkText(`${"x".repeat(9999)}\u{1F600}${"y".repeat(5000)}`);
    expect(spans(chunks)).toEqual([
      [0, 9999],
      [8975, 15_001],
    ]);
    expect(chunks.every((chunk) => chunk.text.isWellFormed())).toBe(true);
  });

  it("keeps a pair whole when an overlap start lands on its low half", () => {
    // The emoji occupies units 8 975–8 976; the second segment would start
    // at 10 000 − 1 024 = 8 976, the pair's low half.
    const chunks = chunkText(`${"x".repeat(8975)}\u{1F600}${"y".repeat(10_000)}`);
    expect(chunks[1]?.offset).toBe(8975);
    expect(chunks.every((chunk) => chunk.text.isWellFormed())).toBe(true);
  });

  it("keeps a fitting line whole without an overlap-only chunk before it", () => {
    expect(spans(chunkText(withProbeLine("M".repeat(9500))))).toEqual([
      [0, 2820],
      [2820, 12_355],
    ]);
  });
});

describe("chunkText: demo and degenerate options", () => {
  it("chunks the demo's long-mixed-notes.md as before the long-line change", async () => {
    // Regression pin: an ordinary multi-line file keeps its chunk boundaries
    // (cached results stay meaningful, design D6).
    const root = await mkdtemp(join(tmpdir(), "codescan-agw-chunks-"));
    try {
      await materializeDemoFixture(root);
      const text = await readFile(join(root, "notes/long-mixed-notes.md"), "utf8");
      expect(spans(chunkText(text))).toEqual([
        [0, 9990],
        [9952, 10_353],
      ]);
    } finally {
      await rm(root, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      });
    }
  });
});

describe("chunkText: degenerate options and tail", () => {
  it("rejects degenerate options instead of resending a covered chunk", () => {
    // limit 10, overlap 9: the second segment starts at 1 and its cut at 11
    // splits the pair at 10–11, falling back to 10 — no progress.
    expect(() => chunkText(`${"x".repeat(10)}\u{1F600}${"x".repeat(10)}`, 10, 9)).toThrow(
      RangeError,
    );
  });

  it("fits a tail of exactly the limit into the last chunk", () => {
    // The second chunk holds a 4 999-char line, its "\n" and a final
    // 5 000-char line: 10 000 units with no trailing newline.
    const text = `${"a".repeat(5000)}\n${"b".repeat(4999)}\n${"c".repeat(5000)}`;
    expect(spans(chunkText(text))).toEqual([
      [0, 5001],
      [5001, 15_001],
    ]);
  });
});

// ── Invariants of the spec requirement "large-file chunking", checked on a
// deterministic spread of texts: line lengths around the limit and the
// overlap, plain ASCII, Cyrillic, emoji and stray CR characters. ──

const LINE_LENGTHS = [
  0, 1, 93, 1023, 1024, 1025, 3000, 8975, 8976, 9000, 9500, 9999, 10_000, 10_001, 12_000, 25_000,
] as const;
const ALPHABETS: readonly (readonly string[])[] = [
  ["a"],
  ["Я", "з"],
  ["a", "\u{1F600}"],
  ["b", "\r"],
];
const SEAM_ENTITY_LENGTHS = [2, 500, 1000] as const;

/** A line of `codePoints` characters cycling through `alphabet`. */
const buildLine = (codePoints: number, alphabet: readonly string[]): string =>
  Array.from({ length: codePoints }, (_, index) => alphabet[index % alphabet.length] ?? "a").join(
    "",
  );

const generatedTexts: readonly string[] = Array.from({ length: 120 }, (_, textIndex) =>
  Array.from({ length: 1 + (textIndex % 6) }, (_, lineIndex) =>
    buildLine(
      LINE_LENGTHS[(textIndex * 7 + lineIndex * 5) % LINE_LENGTHS.length] ?? 0,
      ALPHABETS[(textIndex + lineIndex) % ALPHABETS.length] ?? ["a"],
    ),
  ).join("\n"),
);

/** [start, end) of every line, "\n" excluded. */
const lineSpans = (text: string): readonly (readonly [number, number])[] =>
  text.split("\n").reduce<(readonly [number, number])[]>((acc, line) => {
    const start = (acc.at(-1)?.[1] ?? -1) + 1;
    acc.push([start, start + line.length]);
    return acc;
  }, []);

const lineOf = (text: string, offset: number): number => text.slice(0, offset).split("\n").length;

const insideSomeChunk = (chunks: readonly TextChunk[], start: number, end: number): boolean =>
  chunks.some((chunk) => chunk.offset <= start && end <= chunk.offset + chunk.text.length);

const limitProblem = (chunk: TextChunk, limit: number): readonly string[] =>
  chunk.text.length > limit ? ["longer than the limit"] : [];

const driftProblem = (text: string, chunk: TextChunk, end: number): readonly string[] =>
  chunk.text === text.slice(chunk.offset, end) ? [] : ["text/offset drift"];

const surrogateProblem = (chunk: TextChunk): readonly string[] =>
  chunk.text.isWellFormed() ? [] : ["splits a surrogate pair"];

const startLineProblem = (text: string, chunk: TextChunk): readonly string[] =>
  chunk.startLine === lineOf(text, chunk.offset) ? [] : ["wrong startLine"];

const advanceProblem = (
  chunk: TextChunk,
  previous: TextChunk | undefined,
  end: number,
): readonly string[] => {
  if (previous === undefined) return [];
  const previousEnd = previous.offset + previous.text.length;
  return chunk.offset <= previous.offset || end <= previousEnd
    ? ["does not advance past its predecessor"]
    : [];
};

const gapProblem = (chunk: TextChunk, previousEnd: number): readonly string[] =>
  chunk.offset > previousEnd ? ["leaves a gap"] : [];

interface ChunkViolationInput {
  readonly text: string;
  readonly chunk: TextChunk;
  readonly index: number;
  readonly previous: TextChunk | undefined;
  readonly limit: number;
}

const chunkProblems = ({
  text,
  chunk,
  index,
  previous,
  limit,
}: ChunkViolationInput): readonly string[] => {
  const end = chunk.offset + chunk.text.length;
  const previousEnd = previous === undefined ? 0 : previous.offset + previous.text.length;
  return [
    ...limitProblem(chunk, limit),
    ...driftProblem(text, chunk, end),
    ...surrogateProblem(chunk),
    ...startLineProblem(text, chunk),
    ...advanceProblem(chunk, previous, end),
    ...gapProblem(chunk, previousEnd),
  ].map((problem) => `chunk ${String(index)}: ${problem}`);
};

const chunkViolations = (
  text: string,
  chunks: readonly TextChunk[],
  limit: number,
): readonly string[] =>
  chunks.flatMap((chunk, index) =>
    chunkProblems({ text, chunk, index, previous: chunks[index - 1], limit }),
  );

const coverageViolations = (text: string, chunks: readonly TextChunk[]): readonly string[] => {
  const last = chunks.at(-1);
  return last !== undefined && last.offset + last.text.length === text.length
    ? []
    : ["the tail is not covered"];
};

const lineViolations = (
  text: string,
  chunks: readonly TextChunk[],
  limit: number,
): readonly string[] =>
  lineSpans(text)
    .filter(([start, end]) => end - start <= limit && !insideSomeChunk(chunks, start, end))
    .map(([start]) => `line at ${String(start)} fits the limit but is split`);

const seamViolations = (
  text: string,
  chunks: readonly TextChunk[],
  overlapChars: number,
): readonly string[] =>
  chunks.slice(0, -1).flatMap((chunk) => {
    const seam = chunk.offset + chunk.text.length;
    return SEAM_ENTITY_LENGTHS.filter((length) => length <= overlapChars).flatMap((length) =>
      [seam - 1, seam - Math.floor(length / 2), seam - length + 1]
        .filter(
          (start) =>
            start >= 0 &&
            start + length <= text.length &&
            !text.slice(start, start + length).includes("\n") &&
            !insideSomeChunk(chunks, start, start + length),
        )
        .map(
          (start) =>
            `entity [${String(start)}, ${String(start + length)}) across the seam at ${String(seam)} is cut`,
        ),
    );
  });

describe("chunkText: invariants on generated texts", () => {
  // The wire config and a small-limit one: the same texts, more seams.
  const configs: readonly (readonly [number, number])[] = [
    [AGW_CHUNK_CHARS, AGW_CHUNK_OVERLAP_CHARS],
    [2000, 300],
  ];

  it("holds every chunking invariant", () => {
    const violations = configs.flatMap(([limit, overlap]) =>
      generatedTexts.flatMap((text, textIndex) => {
        const chunks = chunkText(text, limit, overlap);
        return [
          ...chunkViolations(text, chunks, limit),
          ...coverageViolations(text, chunks),
          ...lineViolations(text, chunks, limit),
          ...seamViolations(text, chunks, overlap),
        ].map((problem) => `limit ${String(limit)}: text ${String(textIndex)}: ${problem}`);
      }),
    );
    expect(violations).toEqual([]);
  });
});
