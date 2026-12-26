import { spawn } from "node:child_process";
import { once } from "node:events";

import { type CheckStep, MAX_PARALLEL_STEPS } from "./steps.ts";

interface StepResult {
  readonly id: string;
  readonly outcome: "passed" | "failed" | "skipped";
  readonly elapsedMs: number;
}

export interface RunSummary {
  readonly failed: readonly string[];
  readonly passed: readonly string[];
  readonly skipped: readonly string[];
}

const MS_PER_SECOND = 1000;

const describe = (step: CheckStep): string =>
  [step.command, ...step.args]
    .map((part) => (/\s/u.test(part) ? JSON.stringify(part) : part))
    .join(" ");

const spawnStep = async (step: CheckStep): Promise<number> => {
  const child = spawn(step.command, step.args, {
    env: step.env === undefined ? process.env : { ...process.env, ...step.env },
    stdio: "inherit",
  });
  try {
    const [code, signal] = (await once(child, "close")) as [number | null, NodeJS.Signals | null];
    return signal === null ? (code ?? 1) : 1;
  } catch {
    return 1;
  }
};

const formatSeconds = (elapsedMs: number): string => `${(elapsedMs / MS_PER_SECOND).toFixed(1)}s`;

const runStep = async (step: CheckStep): Promise<StepResult> => {
  if (step.skipReason !== undefined) {
    console.log(`[skip] ${step.id}: ${step.skipReason}`);
    return { id: step.id, outcome: "skipped", elapsedMs: 0 };
  }
  const started = Date.now();
  console.log(`[start] ${step.id}: ${describe(step)}`);
  const code = await spawnStep(step);
  const elapsedMs = Date.now() - started;
  if (code === 0) {
    console.log(`[ok] ${step.id} (${formatSeconds(elapsedMs)})`);
    return { id: step.id, outcome: "passed", elapsedMs };
  }
  console.error(`[fail] ${step.id} exited ${String(code)} (${formatSeconds(elapsedMs)})`);
  return { id: step.id, outcome: "failed", elapsedMs };
};

const runPool = async (steps: readonly CheckStep[]): Promise<StepResult[]> => {
  const queue = [...steps];
  const worker = async (): Promise<StepResult[]> => {
    const results: StepResult[] = [];
    while (queue.length > 0) {
      const step = queue.shift();
      if (step !== undefined) results.push(await runStep(step));
    }
    return results;
  };
  const workerCount = Math.min(MAX_PARALLEL_STEPS, queue.length);
  const workers = Array.from({ length: workerCount }, () => worker());
  return (await Promise.all(workers)).flat();
};

// These steps start their own worker pools or rewrite documents that tests read.
// Drain the ordinary pool before starting one, without changing the phase's failure boundary.
const EXCLUSIVE_STEPS: ReadonlySet<string> = new Set([
  "typecheck",
  "lint",
  "test:ci",
  "docs:diagrams",
]);

const appendResults = (target: StepResult[], items: readonly StepResult[]): void => {
  for (const item of items) target.push(item);
};

const runPhase = async (steps: readonly CheckStep[]): Promise<StepResult[]> => {
  const results: StepResult[] = [];
  let batch: CheckStep[] = [];
  for (const step of steps) {
    if (EXCLUSIVE_STEPS.has(step.id)) {
      appendResults(results, await runPool(batch));
      results.push(await runStep(step));
      batch = [];
    } else {
      batch.push(step);
    }
  }
  appendResults(results, await runPool(batch));
  return results;
};

const phaseNumbers = (steps: readonly CheckStep[]): readonly number[] =>
  [...new Set(steps.map((step) => step.phase))].toSorted((left, right) => left - right);

const summarize = (results: readonly StepResult[]): RunSummary => {
  const byOutcome = (outcome: StepResult["outcome"]): readonly string[] =>
    results.filter((result) => result.outcome === outcome).map((result) => result.id);
  return {
    failed: byOutcome("failed"),
    passed: byOutcome("passed"),
    skipped: byOutcome("skipped"),
  };
};

export const runSteps = async (steps: readonly CheckStep[]): Promise<RunSummary> => {
  const results: StepResult[] = [];
  for (const phase of phaseNumbers(steps)) {
    const phaseSteps = steps.filter((step) => step.phase === phase);
    const phaseResults = await runPhase(phaseSteps);
    for (const result of phaseResults) results.push(result);
    if (phaseResults.some((result) => result.outcome === "failed")) {
      console.error("[stop] later phases skipped after a failed check");
      break;
    }
  }
  return summarize(results);
};
