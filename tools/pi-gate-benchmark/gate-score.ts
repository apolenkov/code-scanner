/// <reference types="node" />

// Direct gate scoring with the product protocol (four `noul` questions,
// file score = maximum answer): the same verdicts the product's gate
// adapter would compute, with usage accounting the product does not keep.

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { PI_GATE_CATEGORIES, PI_GATE_QUESTIONS } from "@codescan/detectors";

import { joinGatePath } from "./scan-spawn.js";

const GATE_TIMEOUT_MS = 30_000;
const SCORE_ATTEMPTS = 2;

interface GateScore {
  readonly score: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const categoryScore = (
  answers: Record<string, unknown>,
  category: string,
): number => {
  const answer = answers[category];
  if (!isRecord(answer)) throw new Error("gate scoring: bad answer shape");
  const score = answer.noul;
  if (
    typeof score !== "number" ||
    !Number.isFinite(score) ||
    score < 0 ||
    score > 1
  ) {
    throw new Error("gate scoring: bad noul score");
  }
  return score;
};

const usageOf = (body: Record<string, unknown>): GateScore => {
  const answers = isRecord(body.answers) ? body.answers : {};
  const values = PI_GATE_CATEGORIES.map((category) =>
    categoryScore(answers, category),
  );
  const usage = isRecord(body.usage) ? body.usage : {};
  const input = usage.input_tokens;
  const output = usage.output_tokens;
  return {
    score: Math.max(...values),
    inputTokens: typeof input === "number" ? input : 0,
    outputTokens: typeof output === "number" ? output : 0,
  };
};

const scoreFile = async (
  gateUrl: string,
  model: string,
  text: string,
): Promise<GateScore> => {
  const response = await fetch(joinGatePath(gateUrl, "/v1/systemone"), {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(GATE_TIMEOUT_MS),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      state: text,
      questions: Object.fromEntries(
        PI_GATE_CATEGORIES.map((category) => [
          category,
          { type: "noul", instructions: PI_GATE_QUESTIONS[category] },
        ]),
      ),
    }),
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok || !isRecord(body)) {
    throw new Error(`gate scoring -> HTTP ${response.status}`);
  }
  return usageOf(body);
};

export interface GateScoring {
  readonly scores: ReadonlyMap<string, number>;
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly errors: number;
  readonly unscored: readonly string[];
}

interface ScoringState {
  readonly scores: Map<string, number>;
  readonly unscored: string[];
  calls: number;
  inputTokens: number;
  outputTokens: number;
  errors: number;
  next: number;
}

const scoreOnce = async (
  gateUrl: string,
  model: string,
  repoDir: string,
  path: string,
  state: ScoringState,
): Promise<void> => {
  const text = await readFile(join(repoDir, path), "utf8");
  for (let attempt = 1; attempt <= SCORE_ATTEMPTS; attempt += 1) {
    state.calls += 1;
    try {
      const result = await scoreFile(gateUrl, model, text);
      state.inputTokens += result.inputTokens;
      state.outputTokens += result.outputTokens;
      state.scores.set(path, result.score);
      return;
    } catch {
      if (attempt === SCORE_ATTEMPTS) {
        state.errors += 1;
        state.unscored.push(path);
      }
    }
  }
};

/** Score every tracked file, bounded by `concurrency`. Failures are
 * fail-open (unscored, excluded from the AUC) like in the product. */
export const scoreCorpus = async (
  gateUrl: string,
  model: string,
  repoDir: string,
  paths: readonly string[],
  concurrency: number,
  onProgress: (done: number, total: number) => void,
): Promise<GateScoring> => {
  const state: ScoringState = {
    scores: new Map(),
    unscored: [],
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    errors: 0,
    next: 0,
  };
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = state.next;
      state.next += 1;
      const path = paths[index];
      if (path === undefined) return;
      await scoreOnce(gateUrl, model, repoDir, path, state);
      onProgress(state.scores.size + state.unscored.length, paths.length);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return {
    scores: state.scores,
    calls: state.calls,
    inputTokens: state.inputTokens,
    outputTokens: state.outputTokens,
    errors: state.errors,
    unscored: state.unscored,
  };
};
