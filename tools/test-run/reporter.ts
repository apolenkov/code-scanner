// Checks the result of a test run, so a green run means the tests really ran: nothing is skipped
// unless the named list allows it, no test is todo, and at least TEST_MIN_EXECUTED tests ran.
// vitest.base.config.ts loads this reporter in every suite.
import { fileURLToPath } from "node:url";

import type { Reporter, Vitest } from "vitest/node";

import { type AllowedSkip, allowedSkips } from "./allowed-skips.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export interface NotRun {
  readonly file: string;
  readonly name: string;
  readonly todo: boolean;
}

export interface Run {
  readonly executed: number;
  readonly notRun: readonly NotRun[];
  readonly minimum: number;
}

export const judgeRun = (
  { executed, notRun, minimum }: Run,
  allowed: readonly AllowedSkip[] = allowedSkips,
): readonly string[] => {
  const unexpected = notRun
    .filter(
      (test) =>
        test.todo ||
        !allowed.some(
          (skip) =>
            test.file === `${ROOT}${skip.file}` &&
            skip.names.includes(test.name) &&
            (skip.when?.() ?? true),
        ),
    )
    .map(({ file, name }) => `skipped or todo: ${file.replace(ROOT, "")} > ${name}`);
  // A floor that is not a number must fail the run rather than pass silently.
  if (!Number.isNaN(minimum) && executed >= minimum) return unexpected;
  return [
    ...unexpected,
    `executed ${String(executed)} tests, expected at least ${String(minimum)}`,
  ];
};

// --changed, related and file filters run a part of the suite, so no floor applies to them.
// Vitest sets the file filters of the command line after onInit and does not type them.
const isPartial = (vitest: Vitest): boolean => {
  const filters: unknown = Reflect.get(vitest, "filenamePattern");
  if (Array.isArray(filters) && filters.length > 0) return true;
  return Boolean(vitest.config.changed) || Boolean(vitest.config.related);
};

// The floor is read once and removed, so a test run started by a test does not inherit it.
const takeMinimum = (): number => {
  const minimum = Number(process.env.TEST_MIN_EXECUTED ?? 0);
  delete process.env.TEST_MIN_EXECUTED;
  return minimum;
};

export const runResultReporter = (): Reporter => {
  const minimum = takeMinimum();
  return {
    onTestRunEnd(modules) {
      // With no test file at all Vitest itself decides whether the run fails.
      const vitest = modules.at(0)?.project.vitest;
      // -t marks every other test as skipped; such a run is a debugging aid, not a check.
      if (vitest === undefined || vitest.config.testNamePattern !== undefined) return;
      const tests = modules.flatMap((module) =>
        Array.from(module.children.allTests(), (test) => ({
          file: module.moduleId,
          name: test.fullName,
          state: test.result().state,
          todo: test.options.mode === "todo",
        })),
      );
      const problems = judgeRun({
        executed: tests.filter(({ state }) => state === "passed" || state === "failed").length,
        notRun: tests.filter(({ state }) => state === "skipped"),
        minimum: isPartial(vitest) ? 0 : minimum,
      });
      if (problems.length === 0) return;
      process.exitCode = 1;
      const lines = problems.map((problem) => `  ${problem}\n`).join("");
      process.stderr.write(`\nTest run rejected:\n${lines}`);
    },
  };
};
