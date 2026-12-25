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
const DIAGRAMS_PREFLIGHT = "docs:diagrams-preflight";
const COMMITS_STEP = "commitlint:commits";

// Full-set phases. Independent steps share one phase so the runner pool starts them together.
// The build runs alone after the checks that read the sources and before the steps that consume
// `dist/`; diagram regeneration waits for the checks that read the documents; mutation of the
// package sources runs alone last, so no test or type check can observe a mutated file.
const PHASE_PREFLIGHT = 1;
const PHASE_INDEPENDENT = 2;
const PHASE_BUILD = 3;
const PHASE_BUILD_CONSUMERS = 4;
const PHASE_MUTATION = 5;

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

const scriptStep = (id: string, phase: number = PHASE_INDEPENDENT): CheckStep => ({
  id,
  command: "pnpm",
  args: [id],
  phase,
});

// Without origin/main a fresh clone has no base branch to compare against.
// Check only the newest commit: older published history may predate the
// current commitlint rules and would fail a root..HEAD range.
const COMMITLINT_WITHOUT_ORIGIN_MAIN_ARGS = ["exec", "commitlint", "--last"] as const;

const FULL_STEPS: readonly CheckStep[] = [
  {
    id: DIAGRAMS_PREFLIGHT,
    command: "node",
    args: ["tools/docs/docs-diagrams.ts", "--check"],
    phase: PHASE_PREFLIGHT,
  },
  {
    id: "secrets:full",
    command: "node",
    args: ["tools/checks/secret-scan.ts"],
    phase: PHASE_INDEPENDENT,
  },
  {
    id: COMMITS_STEP,
    command: "pnpm",
    args: ["exec", "commitlint", "--from", "origin/main", "--to", "HEAD"],
    phase: PHASE_INDEPENDENT,
  },
  {
    id: "audit:dependencies",
    command: "pnpm",
    args: ["audit", "--audit-level", "high"],
    phase: PHASE_INDEPENDENT,
  },
  ...HOOK_SCRIPTS.map((id) => scriptStep(id)),
  scriptStep("spec:check"),
  scriptStep("repo:lint"),
  scriptStep(BUILD_STEP, PHASE_BUILD),
  {
    id: "cli:smoke",
    command: "node",
    args: ["tools/release/cli-smoke.ts"],
    phase: PHASE_BUILD_CONSUMERS,
  },
  {
    id: CI_TESTS_STEP,
    command: "pnpm",
    args: [CI_TESTS_STEP],
    phase: PHASE_BUILD_CONSUMERS,
  },
  scriptStep("mutation", PHASE_MUTATION),
  scriptStep("docs:links"),
  scriptStep("docs:diagrams", PHASE_BUILD_CONSUMERS),
  {
    id: "docs:lychee-online",
    command: "lychee",
    args: ["--config", "lychee.toml", "**/*.md"],
    phase: PHASE_INDEPENDENT,
  },
  {
    id: "e2e:scale-smoke",
    command: "pnpm",
    args: ["--filter", "@codescan/e2e", "scale-smoke"],
    phase: PHASE_BUILD_CONSUMERS,
  },
];

export const FULL_CHECK_STEPS: readonly CheckStep[] = FULL_STEPS;

// The light document checks a fast branch push adds when documents, images or
// `openspec/` changed. `selection.ts` reuses the steps below, so the commands
// exist only here.
const DOCUMENT_CHECK_IDS = new Set([DIAGRAMS_PREFLIGHT, "spec:check", "repo:lint", "docs:links"]);

// Tests that read the repository documents (spec repository-checks): README
// images, the Mermaid diagram list and the release docs. A document edit must
// always run them, so the step takes whole folders holding such tests instead
// of a file list: a new test inside one is covered without touching this file.
// The tracked-tree gates live in `tools/repository` and run in every fast
// plan, see `REPOSITORY_TESTS_STEP`. Tests of the demo corpus stay out: that
// corpus already forces the full set. In `tools/lint` only `spell` scans
// tracked prose, the rest tests lint rules on fixtures. The full set runs the
// same tests inside `test:ci`, so this step belongs to the fast plans only.
const DOCUMENT_TEST_PATHS = ["tools/docs", "tools/release", "tools/lint/spell.test.ts"];

const DOCUMENT_TESTS_ID = "test:documents";

const DOCUMENT_TESTS_STEP: CheckStep = {
  id: DOCUMENT_TESTS_ID,
  command: "pnpm",
  args: [
    "exec",
    "vitest",
    "run",
    "--config",
    "tools/vitest.config.ts",
    ...DOCUMENT_TEST_PATHS,
    "--testTimeout=30000",
  ],
  phase: PHASE_INDEPENDENT,
};

export const documentCheckSteps = (): readonly CheckStep[] => [
  ...FULL_CHECK_STEPS.filter((step) => DOCUMENT_CHECK_IDS.has(step.id)),
  DOCUMENT_TESTS_STEP,
];

const REPOSITORY_TESTS_ID = "test:repository";

// Fast plans run their tests in phase 3, after the quick checks of phase 2.
const FAST_TEST_PHASE = 3;

// The gates in `tools/repository` (the stop-list, the internal ids and the
// core boundary) read the tracked code, so any code edit can break them and
// every fast plan runs this folder. The full set runs the same tests inside
// `test:ci`, so this step belongs to the fast plans only.
export const REPOSITORY_TESTS_STEP: CheckStep = {
  id: REPOSITORY_TESTS_ID,
  command: "pnpm",
  args: [
    "exec",
    "vitest",
    "run",
    "--config",
    "tools/vitest.config.ts",
    "tools/repository",
    "--testTimeout=30000",
  ],
  phase: FAST_TEST_PHASE,
};

const withOriginMainRange = (
  steps: readonly CheckStep[],
  originMainAvailable: boolean,
): readonly CheckStep[] =>
  originMainAvailable
    ? steps
    : steps.map((step) =>
        step.id === COMMITS_STEP ? { ...step, args: COMMITLINT_WITHOUT_ORIGIN_MAIN_ARGS } : step,
      );

// These steps run the stop-list test, which compares the tree with the private names.
const PRIVATE_IDENTIFIER_STEPS = new Set([CI_TESTS_STEP, REPOSITORY_TESTS_ID]);

export const withPrivateIdentifiers = (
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
    PRIVATE_IDENTIFIER_STEPS.has(step.id) ? { ...step, env: { ...step.env, ...env } } : step,
  );
};

// Mutation testing takes minutes, so it runs only in `check:full`, which every merge requires.
const OUTSIDE_PUSH_STEPS = new Set(["mutation", ...HOOK_SCRIPTS]);
// Later steps read the build output, so the build runs alone.
const PUSH_EARLY_PHASES = new Map([
  [DIAGRAMS_PREFLIGHT, 1],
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
