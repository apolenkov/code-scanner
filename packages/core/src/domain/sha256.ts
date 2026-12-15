// Pure-TS SHA-256 (FIPS 180-4, ADR 0027). The domain boundary bans `node:crypto`, so
// the digest is arithmetic on u32 words. Inputs to `stableFindingId` are
// short strings (path+kind+line+detector, a few blocks), so the functional
// reduce/spread style — allocation per round — is deliberate, not a hotspot.

const WORD_BITS = 32;
const WORD_BYTES = 4;
const WORD_HEX_CHARS = 8;
const BLOCK_WORDS = 16;
const BLOCK_BYTES = BLOCK_WORDS * WORD_BYTES;
const ROUND_COUNT = 64;
const STATE_WORDS = 8;
const PAD_LIMIT = 56;
const PAD_MARKER = 0x80;
const BYTE_MASK = 0xff;
const BYTE_BITS = 8;
const HEX_BASE = 16;
const UINT32_RANGE = 2 ** WORD_BITS;

// Message-schedule look-back offsets for w[t] (FIPS 180-4 §4.2.2):
// w[t] = σ1(w[t-2]) + w[t-7] + σ0(w[t-15]) + w[t-16] — expressed as negative
// Array.at offsets because `words` grows by exactly one word per step.
const LOOKBACK_SIGMA1 = -2;
const LOOKBACK_7 = -7;
const LOOKBACK_SIGMA0 = -15;
const LOOKBACK_16 = -16;

/** Indexed access under noUncheckedIndexedAccess: callers only address
 * positions the algorithm constructs — lookbacks stay in-bounds for every
 * round and tables are dense, so the `?? 0` gap cannot fire by
 * construction and is excluded from coverage. */
/* v8 ignore start -- unreachable fallback operand, see the comment above */
const at = (words: readonly number[], index: number): number => words.at(index) ?? 0;
/* v8 ignore stop */

const range = (count: number): readonly number[] =>
  Array.from({ length: count }, (_, index) => index);

const parseHexTable = (hex: string): readonly number[] =>
  hex
    .trim()
    .split(/\s+/)
    .map((cell) => Number.parseInt(cell, HEX_BASE));

const rotr = (x: number, n: number): number => ((x >>> n) | (x << (WORD_BITS - n))) >>> 0;

const shr = (x: number, n: number): number => x >>> n;

// Rotation and shift amounts fixed by FIPS 180-4 §4.1.2.
const BIG_SIGMA0_ROT_B = 13;
const BIG_SIGMA0_ROT_C = 22;
const BIG_SIGMA1_ROT_A = 6;
const BIG_SIGMA1_ROT_B = 11;
const BIG_SIGMA1_ROT_C = 25;
const SMALL_SIGMA0_ROT_A = 7;
const SMALL_SIGMA0_ROT_B = 18;
const SMALL_SIGMA0_SHIFT = 3;
const SMALL_SIGMA1_ROT_A = 17;
const SMALL_SIGMA1_ROT_B = 19;
const SMALL_SIGMA1_SHIFT = 10;

const bigSigma0 = (x: number): number =>
  (rotr(x, 2) ^ rotr(x, BIG_SIGMA0_ROT_B) ^ rotr(x, BIG_SIGMA0_ROT_C)) >>> 0;

const bigSigma1 = (x: number): number =>
  (rotr(x, BIG_SIGMA1_ROT_A) ^ rotr(x, BIG_SIGMA1_ROT_B) ^ rotr(x, BIG_SIGMA1_ROT_C)) >>> 0;

const smallSigma0 = (x: number): number =>
  (rotr(x, SMALL_SIGMA0_ROT_A) ^ rotr(x, SMALL_SIGMA0_ROT_B) ^ shr(x, SMALL_SIGMA0_SHIFT)) >>> 0;

const smallSigma1 = (x: number): number =>
  (rotr(x, SMALL_SIGMA1_ROT_A) ^ rotr(x, SMALL_SIGMA1_ROT_B) ^ shr(x, SMALL_SIGMA1_SHIFT)) >>> 0;

const choose = (e: number, f: number, g: number): number => ((e & f) ^ (~e & g)) >>> 0;

const majority = (a: number, b: number, c: number): number => ((a & b) ^ (a & c) ^ (b & c)) >>> 0;

const bytesToWord = (bytes: readonly number[]): number =>
  bytes.reduce((acc, byte) => ((acc << BYTE_BITS) | byte) >>> 0, 0);

const wordToBytesBE = (word: number): readonly number[] =>
  range(WORD_BYTES).map((index) => (word >>> ((WORD_BYTES - 1 - index) * BYTE_BITS)) & BYTE_MASK);

/** First 32 bits of the fractional parts of the cube roots of the first 64
 * primes — FIPS 180-4 §4.2.2, kept verbatim in spec hex for audit. */
const ROUND_CONSTANTS_HEX =
  "428a2f98 71374491 b5c0fbcf e9b5dba5 3956c25b 59f111f1 923f82a4 ab1c5ed5 " +
  "d807aa98 12835b01 243185be 550c7dc3 72be5d74 80deb1fe 9bdc06a7 c19bf174 " +
  "e49b69c1 efbe4786 0fc19dc6 240ca1cc 2de92c6f 4a7484aa 5cb0a9dc 76f988da " +
  "983e5152 a831c66d b00327c8 bf597fc7 c6e00bf3 d5a79147 06ca6351 14292967 " +
  "27b70a85 2e1b2138 4d2c6dfc 53380d13 650a7354 766a0abb 81c2c92e 92722c85 " +
  "a2bfe8a1 a81a664b c24b8b70 c76c51a3 d192e819 d6990624 f40e3585 106aa070 " +
  "19a4c116 1e376c08 2748774c 34b0bcb5 391c0cb3 4ed8aa4a 5b9cca4f 682e6ff3 " +
  "748f82ee 78a5636f 84c87814 8cc70208 90befffa a4506ceb bef9a3f7 c67178f2";

/** First 32 bits of the fractional parts of the square roots of the first 8
 * primes — FIPS 180-4 §4.2.1 initial hash value H(0). */
const INITIAL_STATE_HEX = "6a09e667 bb67ae85 3c6ef372 a54ff53a 510e527f 9b05688c 1f83d9ab 5be0cd19";

const ROUND_CONSTANTS: readonly number[] = parseHexTable(ROUND_CONSTANTS_HEX);

/** Working state a..h / H(0..7): eight u32 words. */
type State = readonly [number, number, number, number, number, number, number, number];

const toState = (words: readonly number[]): State => {
  /* v8 ignore next -- unreachable guard: toState only reifies the two
     dense 8-word constant tables this module builds itself */
  if (words.length !== STATE_WORDS) {
    throw new Error(
      `sha256: expected ${String(STATE_WORDS)} state words, got ${String(words.length)}`,
    );
  }
  /* v8 ignore next -- the `?? 0` fallbacks cannot fire for the dense
     internal constant tables this is called with; kept for type safety */
  return [
    words[0] ?? 0,
    words[1] ?? 0,
    words[2] ?? 0,
    words[3] ?? 0,
    words[4] ?? 0,
    words[5] ?? 0,
    words[6] ?? 0,
    words[7] ?? 0,
  ];
};

const INITIAL_STATE: State = toState(parseHexTable(INITIAL_STATE_HEX));

const UTF8_ENCODER = new TextEncoder();

const padMessage = (message: readonly number[]): readonly number[] => {
  const bitLength = message.length * BYTE_BITS;
  const zeroPadLength =
    (PAD_LIMIT + BLOCK_BYTES - ((message.length + 1) % BLOCK_BYTES)) % BLOCK_BYTES;
  return [
    ...message,
    PAD_MARKER,
    ...Array.from({ length: zeroPadLength }, () => 0),
    ...wordToBytesBE(Math.floor(bitLength / UINT32_RANGE)),
    ...wordToBytesBE(bitLength >>> 0),
  ];
};

const scheduleTailWord = (words: readonly number[]): number =>
  (smallSigma1(at(words, LOOKBACK_SIGMA1)) +
    at(words, LOOKBACK_7) +
    smallSigma0(at(words, LOOKBACK_SIGMA0)) +
    at(words, LOOKBACK_16)) >>>
  0;

const messageSchedule = (block: readonly number[]): readonly number[] => {
  const base: readonly number[] = range(BLOCK_WORDS).map((wordIndex) =>
    bytesToWord(
      range(WORD_BYTES).map((byteIndex) => at(block, wordIndex * WORD_BYTES + byteIndex)),
    ),
  );
  const schedule = [...base];
  range(ROUND_COUNT - BLOCK_WORDS).forEach(() => {
    schedule.push(scheduleTailWord(schedule));
  });
  return schedule;
};

const compressRound = (registers: State, roundKey: number): State => {
  const [a, b, c, d, e, f, g, h] = registers;
  const sum1 = (h + bigSigma1(e) + choose(e, f, g) + roundKey) >>> 0;
  const sum2 = (bigSigma0(a) + majority(a, b, c)) >>> 0;
  return [(sum1 + sum2) >>> 0, a, b, c, (d + sum1) >>> 0, e, f, g];
};

const addStates = (x: State, y: State): State => [
  (x[0] + y[0]) >>> 0,
  (x[1] + y[1]) >>> 0,
  (x[2] + y[2]) >>> 0,
  (x[3] + y[3]) >>> 0,
  (x[4] + y[4]) >>> 0,
  (x[5] + y[5]) >>> 0,
  (x[6] + y[6]) >>> 0,
  (x[7] + y[7]) >>> 0,
];

const compress = (state: State, block: readonly number[]): State => {
  const schedule = messageSchedule(block);
  const registers = range(ROUND_COUNT).reduce<State>(
    (regs, round) => compressRound(regs, (at(schedule, round) + at(ROUND_CONSTANTS, round)) >>> 0),
    state,
  );
  return addStates(state, registers);
};

/** SHA-256 hex digest of the UTF-8 encoding of `message` (FIPS 180-4). */
export const sha256Hex = (message: string): string => {
  const bytes: readonly number[] = [...UTF8_ENCODER.encode(message)];
  const padded = padMessage(bytes);
  const blockCount = padded.length / BLOCK_BYTES;
  const state = range(blockCount).reduce<State>(
    (acc, blockIndex) =>
      compress(acc, padded.slice(blockIndex * BLOCK_BYTES, (blockIndex + 1) * BLOCK_BYTES)),
    INITIAL_STATE,
  );
  return state.map((word) => word.toString(HEX_BASE).padStart(WORD_HEX_CHARS, "0")).join("");
};
