/// <reference types="node" />

// Prototype (TASK-296, ADR 0020): Kev gate -> direct request to an OpenAI-compatible
// gateway. Benchmark-only: the product still goes
// through Pi. The model answer is parsed and verified by the product's own
// batch code, so both paths are judged by the same rules.

import {
  buildPiBatchSkillInvocation,
  parsePiBatchVerdict,
  type PiBatchEntry,
} from "@codescan/detectors";

import { joinGatePath } from "./scan-spawn.js";

const DIRECT_TIMEOUT_MS = 300_000;
const PROBE_TIMEOUT_MS = 2000;
const DEFAULT_BASE_URL = "https://llm.example.com/v1";
const MAX_TOKENS = 32_768;
const SKILL_PREFIX = /^\/skill:\S+ /u;
const FRONTMATTER = /^---\n[\s\S]*?\n---\n/u;

export interface Usage {
  readonly input: number;
  readonly output: number;
}

/** Closed set of codes: nothing provider-controlled reaches diagnostics. */
export type DirectCode =
  | "direct-no-key"
  | "direct-no-model"
  | "direct-transport"
  | "direct-http"
  | "direct-stop"
  | "direct-verdict-invalid";

export type DirectOutcome =
  | {
      readonly ok: true;
      readonly entries: readonly PiBatchEntry[];
      readonly usage: Usage;
    }
  | { readonly ok: false; readonly code: DirectCode; readonly usage?: Usage };

export interface DirectDeps {
  readonly skillBody: string;
  readonly env: NodeJS.ProcessEnv;
  readonly fetchImpl?: typeof fetch;
  readonly baseUrl?: string;
  readonly model?: string;
  readonly effort?: string;
  /** Pi's system message, sent as role=system when set (parity probe). */
  readonly system?: string;
  /** Pi's `<skill …>` wrapper around the body, when set (parity probe). */
  readonly skillWrap?: { readonly name: string; readonly location: string };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const count = (value: unknown): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;

/** The skill body (frontmatter cut) replaces Pi's `/skill:` expansion. */
export const skillBodyOf = (skillFile: string): string =>
  skillFile.replace(FRONTMATTER, "").trim();

const userContent = (texts: readonly string[], deps: DirectDeps): string => {
  const args = buildPiBatchSkillInvocation(texts).replace(SKILL_PREFIX, "");
  const wrap = deps.skillWrap;
  if (wrap === undefined) return `${deps.skillBody}\n\n${args}`;
  const dir = wrap.location.replace(/\/[^/]*$/u, "");
  return `<skill name="${wrap.name}" location="${wrap.location}">\nReferences are relative to ${dir}.\n\n${deps.skillBody}\n</skill>\n\n${args}`;
};

const requestBody = (
  texts: readonly string[],
  deps: DirectDeps,
  model: string,
): string =>
  JSON.stringify({
    model,
    messages: [
      ...(deps.system === undefined
        ? []
        : [{ role: "system", content: deps.system }]),
      { role: "user", content: userContent(texts, deps) },
    ],
    reasoning_effort: deps.effort ?? "low",
    max_tokens: MAX_TOKENS,
  });

const answerOf = (
  body: unknown,
): { text: string; finish: string; usage: Usage } | undefined => {
  const choices: unknown = isRecord(body) ? body.choices : undefined;
  const choice: unknown = Array.isArray(choices) ? choices[0] : undefined;
  const message = isRecord(choice) ? choice.message : undefined;
  if (
    !isRecord(choice) ||
    !isRecord(message) ||
    typeof message.content !== "string"
  ) {
    return undefined;
  }
  const usage = isRecord(body) && isRecord(body.usage) ? body.usage : {};
  return {
    text: message.content,
    finish:
      typeof choice.finish_reason === "string" ? choice.finish_reason : "",
    usage: {
      input: count(usage.prompt_tokens),
      output: count(usage.completion_tokens),
    },
  };
};

/**
 * One direct batch call, one attempt, never throws. The key comes from
 * `LLM_API_KEY` only and appears only in the Authorization header.
 */
export const callDirectBatch = async (
  texts: readonly string[],
  deps: DirectDeps,
): Promise<DirectOutcome> => {
  const key = deps.env.LLM_API_KEY;
  if (!key) return { ok: false, code: "direct-no-key" };
  const model = (deps.model ?? deps.env.LLM_MODEL)?.trim();
  if (!model) return { ok: false, code: "direct-no-model" };
  const baseUrl = deps.baseUrl ?? deps.env.LLM_BASE_URL ?? DEFAULT_BASE_URL;
  let response: Response;
  try {
    response = await (deps.fetchImpl ?? fetch)(
      joinGatePath(baseUrl, "/chat/completions"),
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(DIRECT_TIMEOUT_MS),
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${key}`,
        },
        body: requestBody(texts, deps, model),
      },
    );
  } catch {
    return { ok: false, code: "direct-transport" };
  }
  if (!response.ok) return { ok: false, code: "direct-http" };
  const answer = answerOf(await response.json().catch(() => undefined));
  if (answer === undefined)
    return { ok: false, code: "direct-verdict-invalid" };
  if (answer.finish !== "stop") {
    return { ok: false, code: "direct-stop", usage: answer.usage };
  }
  const verdict = parsePiBatchVerdict(answer.text, texts.length);
  return verdict.ok
    ? { ok: true, entries: verdict.entries, usage: answer.usage }
    : { ok: false, code: "direct-verdict-invalid", usage: answer.usage };
};

/** Kev answers within two seconds, one attempt; anything else is "down". */
export const probeKev = async (
  gateUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> => {
  try {
    const response = await fetchImpl(joinGatePath(gateUrl, "/v1/models"), {
      redirect: "error",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
};

export interface GateSplit {
  readonly pass: readonly string[];
  readonly skipped: readonly string[];
  /** Files that passed only because the gate could not score them. */
  readonly failOpen: number;
}

/**
 * Gate decision, fail-open exactly like ADR 0013: a file is skipped only
 * when Kev gave it a score below `threshold`; no score (Kev down, error)
 * sends it on to the model, never to "clean".
 */
export const splitByGate = (
  paths: readonly string[],
  scores: ReadonlyMap<string, number> | undefined,
  threshold: number,
): GateSplit => {
  const pass: string[] = [];
  const skipped: string[] = [];
  let failOpen = 0;
  for (const path of paths) {
    const score = scores?.get(path);
    if (score === undefined) {
      failOpen += 1;
      pass.push(path);
    } else if (score < threshold) skipped.push(path);
    else pass.push(path);
  }
  return { pass, skipped, failOpen };
};
