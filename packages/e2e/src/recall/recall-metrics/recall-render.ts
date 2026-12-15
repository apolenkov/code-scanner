// Line-level rendering of recall corpus files: payload lines per format,
// text encodings, long-line and binary layouts, filler. Pure functions over
// the seeded PRNG so the corpus stays byte-deterministic.

import iconv from "iconv-lite";

import type { CaseSpec, FileSpec, FormatSpec } from "../recall-archive/recall-bank.fixture.js";
import { FILLER_KEYS, FILLER_VALUES } from "../recall-archive/recall-bank.fixture.js";
import type { Rng } from "./recall-rng.js";

const BOM = "﻿";
const KIB = 1024;
const TAIL_KIB = 150;
const LARGE_KIB = 1280;
/** Between 100 and 200 KiB: above typical batch sizes, below the Pi limit. */
export const TAIL_TARGET_BYTES = TAIL_KIB * KIB;
/** Above the default 1 MiB read cap. */
export const LARGE_TARGET_BYTES = LARGE_KIB * KIB;
const WINDOWED_KIB = 320;
/** About 2.7 Pi windows of 48k estimated tokens (digits count one token
 * each, other characters 3.5 per token, plus 1.5 per line), still under
 * the 1 MiB read cap: the file reaches Pi and is windowed. */
export const WINDOWED_TARGET_BYTES = WINDOWED_KIB * KIB;
const LONG_LINE_CHARS = 10_500;
const LOREM = "lorem ipsum ";
const BINARY_NOISE_BYTES = 1024;
const BINARY_NUL_HEAD = 16;
const BYTE_RANGE = 256;
const LF = 0x0a;
const CR = 0x0d;

export interface RenderedCase {
  readonly lines: readonly string[];
  /** 0-based offsets of the value lines inside `lines`. */
  readonly first: number;
  readonly last: number;
}

export const valueOf = (spec: CaseSpec, rng: Rng): string =>
  typeof spec.value === "string" ? spec.value : spec.value(rng);

export const fillerLine = (fmt: FormatSpec, rng: Rng): string =>
  fmt.assign(rng.pick(FILLER_KEYS), rng.pick(FILLER_VALUES));

const renderValueLine = (fmt: FormatSpec, spec: CaseSpec, value: string): string => {
  if (spec.mode === "assign") return fmt.assign(spec.key ?? "value", value);
  if (spec.mode === "comment") return fmt.comment(value);
  return (spec.template ?? "{v}").replace("{v}", value);
};

export const renderCase = (fmt: FormatSpec, spec: CaseSpec, value: string): RenderedCase => {
  if (spec.mode === "block") {
    const { before, after, indent } = fmt.block(spec.key ?? "material");
    const body = value.split("\n").map((line) => `${indent}${line}`);
    return {
      lines: [...before, ...body, ...after],
      first: before.length,
      last: before.length + body.length - 1,
    };
  }
  return { lines: [renderValueLine(fmt, spec, value)], first: 0, last: 0 };
};

/** One 10k+ character line: padding in front of the payload line. */
export const longLine = (fmt: FormatSpec, payload: string, format: FileSpec["format"]): string =>
  format === "ts"
    ? `export const padding = "${"x".repeat(LONG_LINE_CHARS)}"; ${payload}`
    : `${LOREM.repeat(Math.ceil(LONG_LINE_CHARS / LOREM.length))}${fmt.comment(payload)}`;

export interface FillSpec {
  readonly fmt: FormatSpec;
  readonly rng: Rng;
  readonly target: number;
}

interface FillState {
  readonly size: number;
  readonly chunks: readonly (readonly string[])[];
  readonly chunk: readonly string[];
}

const FILL_CHUNK = 64;

const fillOne = ({ fmt, rng, target }: FillSpec, state: FillState): FillState => {
  if (state.size >= target) return state;
  const line = fillerLine(fmt, rng);
  const chunk = [...state.chunk, line];
  const full = chunk.length >= FILL_CHUNK;
  return {
    size: state.size + line.length + 1,
    chunks: full ? [...state.chunks, chunk] : state.chunks,
    chunk: full ? [] : chunk,
  };
};

/** Appends filler lines until the text is at least `target` bytes long. */
export const fillToBytes = (lines: readonly string[], fill: FillSpec): readonly string[] => {
  const size = lines.reduce((sum, line) => sum + line.length + 1, 0);
  if (size >= fill.target) return lines;
  const bound = Math.ceil(fill.target / 2) + 1;
  const state = Array.from({ length: bound }).reduce<FillState>((acc) => fillOne(fill, acc), {
    size,
    chunks: [],
    chunk: [],
  });
  const chunks = state.chunk.length === 0 ? state.chunks : [...state.chunks, state.chunk];
  return [...lines, ...chunks.flat()];
};

export const encodeLines = (lines: readonly string[], encoding: FileSpec["encoding"]): Buffer => {
  if (encoding === "utf8-bom-crlf") {
    return Buffer.from(`${BOM}${lines.join("\r\n")}\r\n`, "utf8");
  }
  const text = `${lines.join("\n")}\n`;
  return encoding === "cp1251" ? iconv.encode(text, "cp1251") : Buffer.from(text, "utf8");
};

/** Noise without LF/CR so the whole binary file stays on line 1. */
export const binaryFile = (rng: Rng, value: string): Buffer => {
  const noise = (): Buffer =>
    Buffer.from(
      Array.from({ length: BINARY_NOISE_BYTES }, (_, i) => {
        const byte = i < BINARY_NUL_HEAD ? 0 : rng.int(BYTE_RANGE);
        return byte === LF || byte === CR ? 0 : byte;
      }),
    );
  return Buffer.concat([noise(), Buffer.from(value, "latin1"), noise()]);
};
