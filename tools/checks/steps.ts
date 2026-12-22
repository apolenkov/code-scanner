// One source of the full check composition and shared fast-check definitions.
// `check:full` and the safe fallback of `check:push` execute this list.
import {
  PRIVATE_IDENTIFIERS_ENV,
  REQUIRE_PRIVATE_IDENTIFIERS_ENV,
} from "../repository/private-identifiers/private-identifiers.ts";

export interface CheckStep {
  readonly id: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly phase: number;
  readonly env?: Readonly<Record<string, string>>;
  readonly skipReason?: string;
}

export const MAX_PARALLEL_STEPS = 4;

const BUILD_STEP = "build";
const CI_TESTS_STEP = "test:ci";
const COMMITS_STEP = "commitlint:commits";

/** The scripts that lefthook.yml runs by name before `check:push`; that set does not repeat them. */
export const HOOK_SCRIPTS: readonly string[] = [
  "standards:verify",
  "ls-lint",
  "format",
  "spell",
  "copies",
  "layers",
  "unused",
  "typecheck",
  "lint",
];

const scriptStep = (id: string): CheckStep => ({ id, command: "pnpm", args: [id], phase: 2 });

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
    args: ["tools/docs/docs-diagrams.ts", "--check"],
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
  ...HOOK_SCRIPTS.map(scriptStep),
  scriptStep("spec:check"),
  scriptStep("repo:lint"),
  scriptStep(BUILD_STEP),
  { id: "cli:smoke", command: "node", args: ["tools/release/cli-smoke.ts"], phase: 2 },
  {
    id: CI_TESTS_STEP,
    command: "pnpm",
    args: [CI_TESTS_STEP],
    phase: 2,
    env: { CODESCAN_REQUIRE_GITLEAKS: "1" },
  },
  scriptStep("mutation"),
  scriptStep("docs:links"),
  scriptStep("docs:diagrams"),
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

// Mutation testing takes minutes, so it runs only in `check:full`, which every merge requires.
const OUTSIDE_PUSH_STEPS = new Set(["mutation", ...HOOK_SCRIPTS]);
// Later steps read the build output, so the build runs alone.
const PUSH_EARLY_PHASES = new Map([
  ["docs:diagrams-preflight", 1],
  ["secrets:full", 1],
  [COMMITS_STEP, 1],
  [BUILD_STEP, 2],
]);
const PUSH_MAIN_PHASE = 3;

const forPush = (step: CheckStep): CheckStep => ({
  ...step,
  phase: PUSH_EARLY_PHASES.get(step.id) ?? PUSH_MAIN_PHASE,
});

export const pushCheckSteps = (full: readonly CheckStep[]): readonly CheckStep[] =>
  full
    .filter((step) => !OUTSIDE_PUSH_STEPS.has(step.id))
    .map(forPush)
    // The pool takes steps in list order, so the longest one, the tests, starts first.
    .toSorted(
      (left, right) =>
        left.phase - right.phase ||
        Number(right.id === CI_TESTS_STEP) - Number(left.id === CI_TESTS_STEP),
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
