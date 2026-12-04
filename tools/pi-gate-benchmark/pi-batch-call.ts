/// <reference types="node" />

// The Pi arm of the Kev-gate benchmark: one batch call through the product's
// own process contract (tool-less spawn, env allowlist, ephemeral profile).

import type { PiProviderConfig } from "@codescan/core";
import {
  buildPiBatchSkillInvocation,
  parsePiBatchVerdict,
  parsePiJsonl,
  PI_KILL_GRACE_MS,
  PI_MAX_OUTPUT_BYTES,
  type PiBatchEntry,
  piBatchSkillPath,
  piProcessEnv,
  piProfileDir,
  piSpawnArgs,
  prepareEphemeralProfile,
  removeEphemeralProfile,
  runPiProcess,
} from "@codescan/detectors";

import type { Usage } from "./direct-llm.js";

const PI_TIMEOUT_MS = 300_000;

/** The benchmark's pi provider comes from the environment, never a default:
 * BENCH_PI_PROVIDER_ID, BENCH_PI_API_KEY_ENV (the name of the variable that
 * holds the key) and BENCH_PI_MODEL_ID. */
export const benchPiProvider = (
  env: NodeJS.ProcessEnv = process.env,
): PiProviderConfig => {
  const providerId = env.BENCH_PI_PROVIDER_ID ?? "";
  const apiKeyEnv = env.BENCH_PI_API_KEY_ENV ?? "";
  const modelId = env.BENCH_PI_MODEL_ID ?? "";
  if (providerId === "" || apiKeyEnv === "" || modelId === "") {
    throw new Error(
      "pi benchmark: set BENCH_PI_PROVIDER_ID, BENCH_PI_API_KEY_ENV and BENCH_PI_MODEL_ID",
    );
  }
  return { providerId, apiKeyEnv, modelId };
};

export const piCall = async (
  texts: readonly string[],
  thinking = "low",
  provider: PiProviderConfig = benchPiProvider(),
): Promise<{
  usage: Usage;
  code?: string;
  entries?: readonly PiBatchEntry[];
}> => {
  const profile = await prepareEphemeralProfile(piProfileDir(), provider);
  const run = await runPiProcess({
    args: piSpawnArgs(piBatchSkillPath()).map((a, i, all) =>
      all[i - 1] === "--thinking" ? thinking : a,
    ),
    env: piProcessEnv(profile, provider.apiKeyEnv),
    input: buildPiBatchSkillInvocation(texts),
    timeoutMs: PI_TIMEOUT_MS,
    killGraceMs: PI_KILL_GRACE_MS,
    maxOutputBytes: PI_MAX_OUTPUT_BYTES,
    signal: AbortSignal.timeout(PI_TIMEOUT_MS),
  }).then(
    (value) => ({ ok: true as const, value }),
    () => ({ ok: false as const }),
  );
  await removeEphemeralProfile(profile).catch(() => undefined);
  const message = run.ok ? parsePiJsonl(run.value.stdout) : undefined;
  if (message === undefined)
    return { usage: { input: 0, output: 0 }, code: "pi-run-failed" };
  if (message.stopReason !== "stop" && message.stopReason !== "end_turn") {
    return { usage: message.usage, code: "pi-stop" };
  }
  const verdict = parsePiBatchVerdict(message.text, texts.length);
  return verdict.ok
    ? { usage: message.usage, entries: verdict.entries }
    : { usage: message.usage, code: "pi-verdict-invalid" };
};
