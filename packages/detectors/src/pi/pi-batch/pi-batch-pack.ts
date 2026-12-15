// Token-estimate packing for the Pi batch mode — on by default since
// ADR 0011, off via `--no-pi-batch` (spec
// detector-pi-agent-batch "Pi batch mode"): the estimator, the profile's
// model geometry, the greedy deterministic packer and the usage split.
// Model output and process behaviour live in pi-batch.ts.

import type { PiProviderConfig } from "@codescan/core";

import { loadPiProfile } from "../pi.adapter.js";
import {
  PI_BATCH_OUTPUT_RESERVE_TOKENS,
  PI_BATCH_SKILL_OVERHEAD_TOKENS,
  PI_BATCH_WINDOW_MARGIN,
} from "../pi-domain-hint/pi.constants.js";

/** Model geometry from the bundled profile's models.json — absent when
 * the file or the fields cannot be read; configured bounds then rule. */
export interface PiModelLimits {
  readonly contextWindow?: number;
  readonly maxTokens?: number;
}

export interface PiBatchLimits {
  readonly maxFiles: number;
  readonly maxInputTokens: number;
}

export interface PiBatchPackLimits extends PiBatchLimits {
  readonly contextWindow?: number;
  readonly maxTokens?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asPositiveInt = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/** `contextWindow`/`maxTokens` of the configured model from the profile
 * rendered for `provider` — `{}` on any read or shape failure, never
 * throws. */
export const readPiModelLimits = async (
  profileDir: string,
  provider: PiProviderConfig,
): Promise<PiModelLimits> => {
  const { modelId } = provider;
  const parsed: unknown = await loadPiProfile(profileDir, provider)
    .then((profile): unknown => profile.models)
    .catch(() => undefined);
  if (!isRecord(parsed) || !isRecord(parsed.providers)) {
    return {};
  }
  const models: unknown[] = Object.values(parsed.providers).flatMap((provider) =>
    isRecord(provider) && Array.isArray(provider.models) ? (provider.models as unknown[]) : [],
  );
  const model = models.find((m) => isRecord(m) && m.id === modelId);
  if (!isRecord(model)) {
    return {};
  }
  const contextWindow = asPositiveInt(model.contextWindow);
  const maxTokens = asPositiveInt(model.maxTokens);
  return {
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(maxTokens === undefined ? {} : { maxTokens }),
  };
};

/** Token heuristic without a tokenizer dependency: ~3.5 characters per
 * token plus a per-line cost, except ASCII digits — the model's tokenizer
 * encodes every digit as a token of its own, so a numeric export read at
 * 3.5 characters per token comes out ~3.5x too small (ADR 0025). */
const CHARS_PER_TOKEN = 3.5;
const TOKENS_PER_LINE = 1.5;

/** ASCII digits in `text` (`\d` matches only 0–9). */
export const countDigits = (text: string): number => text.match(/\d/gu)?.length ?? 0;

/** The estimate from counts, so an incremental packer can grow a window
 * line by line without re-scanning it. */
export const estimateFromCounts = (chars: number, digits: number, lines: number): number =>
  Math.round((chars - digits) / CHARS_PER_TOKEN + digits + lines * TOKENS_PER_LINE);

/** Input-token estimate of one file. */
export const estimateTokens = (text: string): number =>
  estimateFromCounts(text.length, countDigits(text), text.split("\n").length);

/** Effective input budget of a `k`-member sub-batch: the fixed request
 * overhead, a per-file answer reserve and a 5 % window margin deducted
 * from the model's context window; the configured bound always applies. */
const inputCeiling = (k: number, limits: PiBatchPackLimits): number =>
  limits.contextWindow === undefined
    ? limits.maxInputTokens
    : Math.min(
        limits.maxInputTokens,
        limits.contextWindow -
          PI_BATCH_SKILL_OVERHEAD_TOKENS -
          k * PI_BATCH_OUTPUT_RESERVE_TOKENS -
          Math.ceil(PI_BATCH_WINDOW_MARGIN * limits.contextWindow),
      );

/** The answer reserve must stay within the model's output budget — the
 * measured headroom is 90 %. */
const OUTPUT_HEADROOM = 0.9;

const memberLimit = (limits: PiBatchPackLimits): number =>
  limits.maxTokens === undefined
    ? limits.maxFiles
    : Math.min(
        limits.maxFiles,
        Math.floor((OUTPUT_HEADROOM * limits.maxTokens) / PI_BATCH_OUTPUT_RESERVE_TOKENS),
      );

const pushGroup = (groups: number[][], group: number[]): void => {
  if (group.length > 0) groups.push(group);
};

/**
 * Greedy deterministic packing in input order (spec: identical input and
 * cache state must produce identical packages). Returns groups of member
 * indices; a member over half the effective input budget forms its own
 * group — the caller sends singletons through the ordinary path.
 */
interface FullGroupRequest {
  readonly current: readonly number[];
  readonly sum: number;
  readonly estimate: number;
  readonly limits: PiBatchPackLimits;
  readonly kLimit: number;
}

const isFullGroup = (request: FullGroupRequest): boolean =>
  request.current.length >= request.kLimit ||
  request.sum + request.estimate > inputCeiling(request.current.length + 1, request.limits);

interface PackCursor {
  readonly current: number[];
  readonly sum: number;
}

interface AddEstimateRequest {
  readonly cursor: PackCursor;
  readonly groups: number[][];
  readonly estimate: number;
  readonly index: number;
  readonly limits: PiBatchPackLimits;
  readonly soloEst: number;
  readonly kLimit: number;
}

const addEstimate = (input: AddEstimateRequest): PackCursor => {
  const solo = input.estimate > input.soloEst;
  const full = isFullGroup({
    current: input.cursor.current,
    sum: input.cursor.sum,
    estimate: input.estimate,
    limits: input.limits,
    kLimit: input.kLimit,
  });
  if (solo) {
    pushGroup(input.groups, input.cursor.current);
    input.groups.push([input.index]);
    return { current: [], sum: 0 };
  }
  if (full) {
    pushGroup(input.groups, input.cursor.current);
    return { current: [input.index], sum: input.estimate };
  }
  input.cursor.current.push(input.index);
  return { current: input.cursor.current, sum: input.cursor.sum + input.estimate };
};

export const packBatchMembers = (
  estimates: readonly number[],
  limits: PiBatchPackLimits,
): readonly (readonly number[])[] => {
  const kLimit = memberLimit(limits);
  const soloEst = inputCeiling(1, limits) / 2;
  const groups: number[][] = [];
  let cursor: PackCursor = { current: [], sum: 0 };
  for (const [index, estimate] of estimates.entries()) {
    cursor = addEstimate({ cursor, groups, estimate, index, limits, soloEst, kLimit });
  }
  pushGroup(groups, cursor.current);
  return groups;
};

/** `usage` of one shared call split evenly over `count` members; the
 * remainder goes to the first member (spec "batch-mode accounting"). */
export const splitUsage = (
  usage: { readonly input: number; readonly output: number },
  count: number,
): readonly { readonly input: number; readonly output: number }[] => {
  const input = Math.floor(usage.input / count);
  const output = Math.floor(usage.output / count);
  return Array.from({ length: count }, (_, index) => ({
    input: input + (index === 0 ? usage.input - input * count : 0),
    output: output + (index === 0 ? usage.output - output * count : 0),
  }));
};
