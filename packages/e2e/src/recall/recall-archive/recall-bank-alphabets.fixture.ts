// Internal domains, alphabets and checksum helpers of the recall bank.

import { crc32 } from "node:zlib";

import type { Rng } from "../recall-metrics/recall-rng.js";

/** Internal domains handed to the oss detector through its `domains` option. */
export const CORPUS_DOMAINS: readonly string[] = [
  "corp-int.example",
  "intranet.invalid",
  "stand.test",
];
export const [DOMAIN_A = "", DOMAIN_B = "", DOMAIN_C = ""] = CORPUS_DOMAINS;
/** Reserved host that is deliberately NOT an internal domain. */
export const VENDOR_HOST = "vendor.invalid";

export const ALPHA_B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const ALPHA_B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
export const ALPHA_B64URL = `${ALPHA_B62}-_`;
export const ALPHA_PEM = `${ALPHA_B62}+/`;
export const ALPHA_HEX = "0123456789abcdef";
export const ALPHA_DIGITS = "0123456789";

/* ── Checksums (the corpus plants WRONG ones on purpose) ── */

export const BASE62_WIDTH = 6;

/** GitHub classic token CRC: base62(crc32(30-char body)), 6 chars. */
export const githubTokenCrc = (body: string): string => {
  const crc = crc32(body);
  return Array.from({ length: BASE62_WIDTH }, (_, i) =>
    ALPHA_B62.charAt(
      Math.floor(crc / ALPHA_B62.length ** (BASE62_WIDTH - 1 - i)) % ALPHA_B62.length,
    ),
  ).join("");
};

const INN_MODULUS = 11;
const DECIMAL = 10;

const weightedCheck = (digits: readonly number[], weights: readonly number[]): number =>
  (digits.reduce((sum, digit, i) => sum + digit * (weights[i] ?? 0), 0) % INN_MODULUS) % DECIMAL;

/** Weights of the digits in the official checksum, in the order of the digits. */
const INN12_W1 = "7 2 4 10 3 5 9 4 6 8".split(" ").map(Number);
const INN12_W2 = "3 7 2 4 10 3 5 9 4 6 8".split(" ").map(Number);

/** Official 12-digit INN checksum (two control digits). */
export const innValid = (digits: string): boolean => {
  if (!/^\d{12}$/.test(digits)) return false;
  const d = Array.from(digits, Number);
  return [INN12_W1, INN12_W2].every(
    (weights) => weightedCheck(d.slice(0, weights.length), weights) === d[weights.length],
  );
};

/** Digits before the control number. */
const SNILS_BODY_DIGITS = 9;
const SNILS_MODULUS = 101;
const SNILS_CONTROL_DIVISOR = 100;

const snilsControl = (sum: number): number => {
  if (sum < SNILS_CONTROL_DIVISOR) return sum;
  if (sum === SNILS_CONTROL_DIVISOR || sum === SNILS_MODULUS) return 0;
  return sum % SNILS_MODULUS;
};

/** Official SNILS checksum (11 digits, last two are the control number). */
export const snilsValid = (digits: string): boolean => {
  if (!/^\d{11}$/.test(digits)) return false;
  const d = Array.from(digits, Number);
  const sum = d
    .slice(0, SNILS_BODY_DIGITS)
    .reduce((acc, digit, i) => acc + digit * (SNILS_BODY_DIGITS - i), 0);
  return snilsControl(sum) === Number(digits.slice(SNILS_BODY_DIGITS));
};

/** Redraws until `accept` holds (the accepted set is large, so it is shallow). */
export const drawUntil = (draw: () => string, accept: (value: string) => boolean): string => {
  const value = draw();
  return accept(value) ? value : drawUntil(draw, accept);
};

/** Random digit strings whose checksum is WRONG. */
export const wrongDigits = (r: Rng, length: number, valid: (digits: string) => boolean): string =>
  drawUntil(
    () => r.str(ALPHA_DIGITS, length),
    (digits) => !valid(digits),
  );
