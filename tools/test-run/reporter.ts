// Checks the result of a test run, so a green run means the tests really ran: nothing is skipped
// unless the named list allows it, no test is todo, and at least TEST_MIN_EXECUTED tests ran.
// vitest.base.config.ts loads this reporter in every suite.
import { fileURLToPath } from "node:url";

import type { Reporter, Vitest } from "vitest/node";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export interface AllowedSkip {
  readonly file: string;
  // A part of the full test name as the runner prints it.
  readonly name: string;
  readonly reason: string;
  // Without it the skip is always lawful.
  readonly when?: () => boolean;
}

export interface NotRun {
  readonly file: string;
  readonly name: string;
  readonly todo: boolean;
}

// CODESCAN_REQUIRE_GITLEAKS=1 (CI and the full check) makes a missing binary a failure.
const gitleaksOptional = (): boolean => process.env.CODESCAN_REQUIRE_GITLEAKS !== "1";
const isRoot = (): boolean => process.getuid?.() === 0;

const NEEDS_GITLEAKS = "needs the gitleaks binary";
const BINARY_REQUIRED = "gitleaks binary is installed when required";
const gitleaks = (file: string, name: string): AllowedSkip => ({
  file: `packages/detectors/src/oss/${file}`,
  name,
  reason: NEEDS_GITLEAKS,
  when: gitleaksOptional,
});
const ADAPTER_FAILURES = "gitleaks-tmp-sweep/gitleaks.adapter-failures.test.ts";
const notAsRoot = (file: string, name: string): AllowedSkip => ({
  file: `packages/detectors/src/oss/${file}`,
  name,
  reason: "root ignores the file permissions this test relies on",
  when: () => isRoot() || process.platform === "win32",
});
const live = (file: string, name: string): AllowedSkip => ({
  file: `packages/e2e/src/${file}`,
  name,
  reason: "an opt-in run that needs a live service or an explicit switch",
});

export const allowedSkips: readonly AllowedSkip[] = [
  {
    file: "apps/cli/src/serve.test.ts",
    name: "serves the built viewer document",
    reason: "needs the built viewer",
  },
  {
    file: "apps/cli/src/args/env-file.test.ts",
    name: "returns without blocking on a",
    reason: "needs mkfifo",
  },
  {
    file: "apps/cli/src/args/env-file.test.ts",
    name: "keeps TLS verification on",
    reason: "needs /usr/bin/openssl",
  },
  {
    file: "apps/cli/src/retry-attempts/same-text-paths.test.ts",
    name: "same text under a name gitleaks skips",
    reason: NEEDS_GITLEAKS,
    when: gitleaksOptional,
  },
  {
    file: "packages/core/src/infrastructure/encoding-adapter/file-source.adapter-open-races.test.ts",
    name: "reads a tracked path whose disk casing differs",
    reason: "needs a case-insensitive volume",
  },
  {
    file: "packages/detectors/src/oss/corp-toml/corp-toml.test.ts",
    name: BINARY_REQUIRED,
    reason: "the binary is not required in this run",
    when: gitleaksOptional,
  },
  gitleaks("corp-toml/corp-toml.test.ts", "real gitleaks binary"),
  gitleaks("gitleaks.suppression.test.ts", "gitleaks suppression by the scanned repo"),
  gitleaks("gitleaks-tmp-sweep/gitleaks.unpack-limit.test.ts", "real binary"),
  gitleaks("gitleaks-tmp-sweep/gitleaks.archive-names.test.ts", "names that look like archives"),
  gitleaks("gitleaks-tmp-sweep/gitleaks.lock-names.test.ts", "gitleaks skipped names"),
  gitleaks("gitleaks-exec/gitleaks-signature.test.ts", "gitleaks file signatures"),
  notAsRoot(ADAPTER_FAILURES, "an orphan that cannot"),
  notAsRoot(ADAPTER_FAILURES, "staging copy failure"),
  notAsRoot("gitleaks-tmp-sweep/gitleaks-tmp-sweep.test.ts", "counts a removal failure"),
  notAsRoot("gitleaks-stage-archive/gitleaks-stage.adapter-encoding.test.ts", "under the pool"),
  notAsRoot("gitleaks-stage-archive/gitleaks-stage.adapter.test.ts", "an EACCES while creating"),
  {
    file: "packages/detectors/src/oss/gitleaks-stage-archive/gitleaks-stage.adapter.test.ts",
    name: "preserves manifest spelling",
    reason: "needs a case-insensitive volume",
  },
  {
    file: "packages/detectors/src/oss/gitleaks-exec/gitleaks-report-archive.test.ts",
    name: "name holds backslash",
    reason: "backslash separates path parts on Windows",
    when: () => process.platform === "win32",
  },
  live("scale-smoke.test.ts", "~5000-file corpus"),
  {
    file: "packages/e2e/src/recall/recall-oss.test.ts",
    name: BINARY_REQUIRED,
    reason: "the binary is not required in this run",
    when: gitleaksOptional,
  },
  {
    file: "packages/e2e/src/recall/recall-oss.test.ts",
    name: "recall corpus",
    reason: NEEDS_GITLEAKS,
    when: gitleaksOptional,
  },
  live("recall/recall-live.test.ts", "live Pi measurement"),
  live("recall/recall-compare.test.ts", "comparison with bare scanners"),
  live("live-canary.test.ts", "agw: "),
  live("live-canary.test.ts", "pi: slim profile"),
  {
    file: "tools/release-archive/stop-list.test.ts",
    name: "checks the private list when available",
    reason: "the private list is not on this machine",
  },
];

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
            test.name.includes(skip.name) &&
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
