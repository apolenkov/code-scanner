// One source of the full check composition and shared fast-check definitions.
// `check:full` and the safe fallback of `check:push` execute this list.
import {
  PRIVATE_IDENTIFIERS_ENV,
  REQUIRE_PRIVATE_IDENTIFIERS_ENV,
} from "../release-archive/private-identifiers/private-identifiers.ts";

export interface CheckStep {
  readonly id: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly phase: number;
  readonly env?: Readonly<Record<string, string>>;
  readonly skipReason?: string;
}

export const MAX_PARALLEL_STEPS = 4;
export const ESLINT_FAST_ARGS = [
  "exec",
  "eslint",
  "--max-warnings",
  "0",
  "--no-warn-ignored",
  "--cache",
  "--cache-location",
  "node_modules/.cache/eslint/",
] as const;
export const ESLINT_GUARD_FAST_ARGS = [
  "exec",
  "eslint",
  "--no-inline-config",
  "--config",
  "eslint-config/suppression-guard.ts",
  "--max-warnings",
  "0",
  "--no-warn-ignored",
  "--cache",
  "--cache-location",
  "node_modules/.cache/eslint-suppression/",
] as const;

const LINT = "lint";
const FORMAT_STEP = "format:check";
const TYPES_STEP = "typecheck";
const BUILD_STEP = "build";
const NAMES_STEP = "ls-lint";
const ESLINT_STEP = "lint:eslint";
const GUARD_STEP = "lint:guard";
const CI_TESTS_STEP = "test:ci";
const PUSH_TESTS_STEP = "test";
const COMMITS_STEP = "commitlint:commits";

const fullStep = (id: string, script: string): CheckStep => ({
  id,
  command: "pnpm",
  args: [script],
  phase: 2,
});

const sequential = (steps: readonly CheckStep[]): readonly CheckStep[] =>
  steps.map((step, index) => ({ ...step, phase: index + 1 }));

// Without origin/main a fresh clone has no base branch to compare against.
// Check only the newest commit: older published history may predate the
// current commitlint rules and would fail a root..HEAD range.
const COMMITLINT_WITHOUT_ORIGIN_MAIN_ARGS = ["exec", "commitlint", "--last"] as const;

const FULL_STEPS: readonly CheckStep[] = [
  {
    id: "docs:diagrams-preflight",
    command: "node",
    args: ["tools/docs-diagrams.ts", "--check"],
    phase: 1,
  },
  { id: "secrets:full", command: "node", args: ["tools/checks/secret-scan.ts"], phase: 1 },
  {
    id: COMMITS_STEP,
    command: "pnpm",
    args: ["exec", "commitlint", "--from", "origin/main", "--to", "HEAD"],
    phase: 1,
  },
  {
    id: "audit:dependencies",
    command: "pnpm",
    args: ["audit", "--audit-level", "high"],
    phase: 2,
  },
  fullStep("standards:verify", "standards:verify"),
  fullStep(FORMAT_STEP, FORMAT_STEP),
  fullStep(LINT, LINT),
  fullStep(TYPES_STEP, TYPES_STEP),
  fullStep("layers", "layers"),
  fullStep("copies", "copies"),
  fullStep("spec:check", "spec:check"),
  fullStep("repo:lint", "repo:lint"),
  fullStep(BUILD_STEP, BUILD_STEP),
  { id: "cli:smoke", command: "node", args: ["tools/cli-smoke.ts"], phase: 2 },
  {
    id: CI_TESTS_STEP,
    command: "pnpm",
    args: [CI_TESTS_STEP],
    phase: 2,
    env: { CODESCAN_REQUIRE_GITLEAKS: "1" },
  },
  fullStep("mutation", "mutation"),
  fullStep("docs:links", "docs:links"),
  fullStep("docs:diagrams", "docs:diagrams"),
  {
    id: "docs:lychee-online",
    command: "lychee",
    args: ["--config", "lychee.toml", "**/*.md"],
    phase: 2,
  },
  {
    id: "e2e:scale-smoke",
    command: "pnpm",
    args: ["--filter", "@codescan/e2e", "scale-smoke"],
    phase: 2,
  },
];

export const FULL_CHECK_STEPS: readonly CheckStep[] = sequential(FULL_STEPS);

const withOriginMainRange = (
  steps: readonly CheckStep[],
  originMainAvailable: boolean,
): readonly CheckStep[] =>
  originMainAvailable
    ? steps
    : steps.map((step) =>
        step.id === COMMITS_STEP ? { ...step, args: COMMITLINT_WITHOUT_ORIGIN_MAIN_ARGS } : step,
      );

const withPrivateIdentifiers = (
  steps: readonly CheckStep[],
  requirePrivateIdentifiers: boolean,
  privateIdentifiersPath?: string,
): readonly CheckStep[] => {
  const env: Record<string, string> = {};
  if (requirePrivateIdentifiers) env[REQUIRE_PRIVATE_IDENTIFIERS_ENV] = "1";
  if (privateIdentifiersPath !== undefined && privateIdentifiersPath.trim() !== "") {
    env[PRIVATE_IDENTIFIERS_ENV] = privateIdentifiersPath;
  }
  if (Object.keys(env).length === 0) return steps;
  return steps.map((step) =>
    step.id === CI_TESTS_STEP ? { ...step, env: { ...step.env, ...env } } : step,
  );
};

// The push hook must finish within a minute. Mutation testing and the scale smoke run take too
// long for it, so they stay in `check:full`, which every merge requires.
const MANUAL_ONLY_STEPS = new Set(["mutation", "e2e:scale-smoke"]);
// These run one after another: ls-lint fails when a build rewrites a folder it is walking, and
// later steps read the build output.
const PUSH_EARLY_PHASES = new Map([
  ["docs:diagrams-preflight", 1],
  ["secrets:full", 1],
  [COMMITS_STEP, 1],
  [NAMES_STEP, 1],
  [BUILD_STEP, 2],
]);
const PUSH_MAIN_PHASE = 3;
// The parts of the `lint` script, run side by side.
const LINT_PARTS = [ESLINT_STEP, GUARD_STEP, "spell", NAMES_STEP, "structure:size"];
// The pool takes steps in list order, so the longest ones start first.
const LONGEST_PUSH_STEPS = [PUSH_TESTS_STEP, ESLINT_STEP, TYPES_STEP, FORMAT_STEP];
// The hook lints with the ESLint cache and tests without coverage; `check:full` does neither.
const PUSH_ARGS = new Map<string, readonly string[]>([
  [ESLINT_STEP, [...ESLINT_FAST_ARGS, "--concurrency=4", "."]],
  [GUARD_STEP, [...ESLINT_GUARD_FAST_ARGS, "."]],
]);

const splitLint = (step: CheckStep): readonly CheckStep[] =>
  step.id === LINT ? LINT_PARTS.map((part) => fullStep(part, part)) : [step];

const forPush = (step: CheckStep): CheckStep => {
  const phase = PUSH_EARLY_PHASES.get(step.id) ?? PUSH_MAIN_PHASE;
  if (step.id === CI_TESTS_STEP) {
    return { ...step, id: PUSH_TESTS_STEP, args: [PUSH_TESTS_STEP], phase };
  }
  return { ...step, args: PUSH_ARGS.get(step.id) ?? step.args, phase };
};

const longestFirst = (step: CheckStep): number => {
  const index = LONGEST_PUSH_STEPS.indexOf(step.id);
  return index === -1 ? LONGEST_PUSH_STEPS.length : index;
};

export const pushCheckSteps = (full: readonly CheckStep[]): readonly CheckStep[] =>
  full
    .filter((step) => !MANUAL_ONLY_STEPS.has(step.id))
    .flatMap(splitLint)
    .map(forPush)
    .toSorted(
      (left, right) => left.phase - right.phase || longestFirst(left) - longestFirst(right),
    );

export const fullCheckSteps = (
  requirePrivateIdentifiers: boolean,
  originMainAvailable = true,
  privateIdentifiersPath?: string,
): readonly CheckStep[] =>
  withPrivateIdentifiers(
    withOriginMainRange(FULL_CHECK_STEPS, originMainAvailable),
    requirePrivateIdentifiers,
    privateIdentifiersPath,
  );
