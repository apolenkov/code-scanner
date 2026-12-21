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
  fullStep("format:check", "format:check"),
  fullStep(LINT, LINT),
  fullStep("typecheck", "typecheck"),
  fullStep("layers", "layers"),
  fullStep("copies", "copies"),
  fullStep("spec:check", "spec:check"),
  fullStep("repo:lint", "repo:lint"),
  fullStep("build", "build"),
  { id: "cli:smoke", command: "node", args: ["tools/cli-smoke.ts"], phase: 2 },
  {
    id: "test:ci",
    command: "pnpm",
    args: ["test:ci"],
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
    step.id === "test:ci" ? { ...step, env: { ...step.env, ...env } } : step,
  );
};

// The push hook must finish within a minute. Mutation testing alone takes about three, so it
// stays in `check:full`, which every merge requires.
const MANUAL_ONLY_STEPS = new Set(["mutation"]);
// Later steps read the build output; the rest of the first phase is short.
const PUSH_FIRST_PHASE = new Set([
  "docs:diagrams-preflight",
  "secrets:full",
  COMMITS_STEP,
  "build",
]);
// The parts of the `lint` script, run side by side.
const LINT_PARTS = ["lint:eslint", "lint:guard", "spell", "ls-lint", "structure:size"];
// The pool takes steps in list order, so the longest ones start first.
const LONGEST_PUSH_STEPS = [
  "test:ci",
  ...LINT_PARTS.filter((part) => part !== "spell"),
  "typecheck",
];

const splitLint = (step: CheckStep): readonly CheckStep[] =>
  step.id === LINT ? LINT_PARTS.map((part) => fullStep(part, part)) : [step];

const longestFirst = (step: CheckStep): number => {
  const index = LONGEST_PUSH_STEPS.indexOf(step.id);
  return index === -1 ? LONGEST_PUSH_STEPS.length : index;
};

export const pushCheckSteps = (full: readonly CheckStep[]): readonly CheckStep[] =>
  full
    .filter((step) => !MANUAL_ONLY_STEPS.has(step.id))
    .flatMap(splitLint)
    .map((step) => ({ ...step, phase: PUSH_FIRST_PHASE.has(step.id) ? 1 : 2 }))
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
