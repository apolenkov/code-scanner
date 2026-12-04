/// <reference types="node" />

// Pure corpus planning for the Pi-gate benchmark: quotas, deterministic
// PRNG and file specs. No I/O — the writer lives in generate.ts.

import {
  BORDERLINE_LINES,
  CLEAN_LINES,
  SENSITIVE_LINES,
  type SensitiveCategory,
  SLOT,
} from "./bank.js";
import {
  CORPUS_LANGUAGES,
  type CorpusLanguage,
  LANGUAGE_DIRECTORIES,
  LANGUAGE_EXTENSIONS,
} from "./render.js";
import { renderFile } from "./render.js";

export type PlanBucket = "sensitive" | "clean" | "borderline";

interface PatternSlot {
  readonly bucket: PlanBucket;
  readonly category: SensitiveCategory | null;
}

const SENSITIVE_SLOTS = 40;
const CLEAN_SLOTS = 40;
const BORDERLINE_SLOTS = 20;
const SPREAD_STRIDE = 13;
const HEX_DIGITS = 16;
const HEX_LENGTH = 8;

/** 100-slot quota pattern: 40 sensitive (13/9/7/6/5 by category),
 * 40 clean, 20 borderline. File i takes slot i % 100. */
const SENSITIVE_DISTRIBUTION: readonly {
  readonly category: SensitiveCategory;
  readonly count: number;
}[] = [
  { category: "credentials", count: 13 },
  { category: "personal", count: 9 },
  { category: "corporate", count: 7 },
  { category: "marker", count: 6 },
  { category: "internal-domain", count: 5 },
];

const spreadSensitive = (): SensitiveCategory[] => {
  const grouped: SensitiveCategory[] = [];
  for (const entry of SENSITIVE_DISTRIBUTION) {
    for (let k = 0; k < entry.count; k += 1) grouped.push(entry.category);
  }
  // Coprime stride spreads categories across slots instead of grouping.
  const spread: SensitiveCategory[] = new Array<SensitiveCategory>(
    SENSITIVE_SLOTS,
  );
  for (let k = 0; k < SENSITIVE_SLOTS; k += 1) {
    const source = grouped[k];
    if (source === undefined) throw new Error("pattern build failed");
    spread[(k * SPREAD_STRIDE) % SENSITIVE_SLOTS] = source;
  }
  return spread;
};

const buildPattern = (): readonly PatternSlot[] => [
  ...spreadSensitive().map((category): PatternSlot => ({
    bucket: "sensitive",
    category,
  })),
  ...Array.from({ length: CLEAN_SLOTS }, (): PatternSlot => ({
    bucket: "clean",
    category: null,
  })),
  ...Array.from({ length: BORDERLINE_SLOTS }, (): PatternSlot => ({
    bucket: "borderline",
    category: null,
  })),
];

const PATTERN = buildPattern();

const PRNG_INCREMENT = 0x6d_2b_79_f5;
const PRNG_MIX_SHIFT_A = 15;
const PRNG_MIX_SHIFT_B = 7;
const PRNG_MIX_ADDEND = 61;
const PRNG_MIX_SHIFT_C = 14;
const PRNG_RANGE = 4_294_967_296;

/** Mulberry32 — small deterministic PRNG, the only entropy source. */
const createPrng = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + PRNG_INCREMENT) >>> 0;
    let mix = state;
    mix = Math.imul(mix ^ (mix >>> PRNG_MIX_SHIFT_A), mix | 1);
    mix ^=
      mix + Math.imul(mix ^ (mix >>> PRNG_MIX_SHIFT_B), mix | PRNG_MIX_ADDEND);
    return ((mix ^ (mix >>> PRNG_MIX_SHIFT_C)) >>> 0) / PRNG_RANGE;
  };
};

const HEX = "0123456789abcdef";

const hexOf = (rand: () => number, length: number): string =>
  Array.from(
    { length },
    () => HEX[Math.floor(rand() * HEX_DIGITS)] ?? "0",
  ).join("");

const pickMany = <T>(
  rand: () => number,
  pool: readonly T[],
  count: number,
): T[] => {
  const taken = new Set<number>();
  const out: T[] = [];
  while (out.length < count && taken.size < pool.length) {
    const index = Math.floor(rand() * pool.length);
    if (taken.has(index)) continue;
    taken.add(index);
    const item = pool[index];
    if (item !== undefined) out.push(item);
  }
  return out;
};

const fillSlots = (rand: () => number, line: string): string =>
  line.includes(SLOT) ? line.replaceAll(SLOT, hexOf(rand, HEX_LENGTH)) : line;

interface PlannedFile {
  readonly relativePath: string;
  readonly language: CorpusLanguage;
  readonly bucket: PlanBucket;
  readonly category: SensitiveCategory | null;
  readonly content: string;
}

const STEMS = {
  sensitive: "svc-config",
  clean: "svc-settings",
  borderline: "svc-sample",
} as const;

const CLEAN_BODY_LINES = 5;
const MIXED_BODY_LINES = 2;
const SENSITIVE_EXTRA_LINES = 2;
const BORDERLINE_EXTRA_LINES = 3;

const bodyFor = (rand: () => number, slot: PatternSlot): readonly string[] => {
  const cleanCount =
    slot.bucket === "clean" ? CLEAN_BODY_LINES : MIXED_BODY_LINES;
  const body: string[] = [
    `benchmark_hex = "${hexOf(rand, HEX_LENGTH)}"`,
    ...pickMany(rand, CLEAN_LINES, cleanCount).map((line) =>
      fillSlots(rand, line),
    ),
  ];
  if (slot.bucket === "sensitive") {
    const category = slot.category;
    if (category === null) throw new Error("sensitive slot w/o category");
    for (const line of pickMany(
      rand,
      SENSITIVE_LINES[category],
      SENSITIVE_EXTRA_LINES,
    )) {
      body.push(fillSlots(rand, line));
    }
  } else if (slot.bucket === "borderline") {
    for (const line of pickMany(
      rand,
      BORDERLINE_LINES,
      BORDERLINE_EXTRA_LINES,
    )) {
      body.push(fillSlots(rand, line));
    }
  }
  return body;
};

/** Fisher-Yates on the plan PRNG: bookmarks must not sit at fixed offsets. */
const shuffleInPlace = (rand: () => number, body: string[]): void => {
  for (let k = body.length - 1; k > 0; k -= 1) {
    const j = Math.floor(rand() * (k + 1));
    const a = body[k];
    const b = body[j];
    if (a !== undefined && b !== undefined) {
      body[k] = b;
      body[j] = a;
    }
  }
};

const PAD_WIDTH = 3;

/** Pure plan: every byte of the corpus without touching the fs. */
export const planCorpus = (count: number, seed: number): PlannedFile[] => {
  const rand = createPrng(seed);
  return Array.from({ length: count }, (_, index) => {
    const slot = PATTERN[index % PATTERN.length];
    if (slot === undefined) throw new Error("pattern slot missing");
    const language = CORPUS_LANGUAGES[index % CORPUS_LANGUAGES.length];
    if (language === undefined) throw new Error("language slot missing");
    const body = [...bodyFor(rand, slot)];
    shuffleInPlace(rand, body);
    const padded = String(index).padStart(PAD_WIDTH, "0");
    const relativePath =
      `${LANGUAGE_DIRECTORIES[language]}/${STEMS[slot.bucket]}-${padded}` +
      `.${LANGUAGE_EXTENSIONS[language]}`;
    return {
      relativePath,
      language,
      bucket: slot.bucket,
      category: slot.category,
      content: renderFile(language, `${slot.bucket}-${padded}`, body),
    };
  });
};
