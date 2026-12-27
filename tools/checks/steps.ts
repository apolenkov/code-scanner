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
const LAYERS_STEP = "layers";
const SCALE_SMOKE_STEP = "e2e:scale-smoke";

// Within a phase the runner pools ordinary steps between exclusive checks.
// The build runs alone after the checks that read the sources and before the steps that consume
// `dist/`; the measured scale-smoke runs alone after the build consumers, because its budget is
// a throughput measurement and must not share the pool with the tests; mutation of the package
// sources runs alone last, so no test or type check can observe a mutated file.
const PHASE_PREFLIGHT = 1;
const PHASE_INDEPENDENT = 2;
const PHASE_BUILD = 3;
const PHASE_BUILD_CONSUMERS = 4;
const PHASE_SCALE_SMOKE = 5;
const PHASE_MUTATION = 6;

/**
 * The whole-repository static scripts. The push fallback and `pnpm check:full` run all of
 * them; a fast push runs only `layers` from this list, and only with a touched package,
 * see `typeAndLayerSteps`.
 */
export const STATIC_CHECK_SCRIPTS: readonly string[] = [
  "standards:verify",
  "ls-lint",
  "format",
  "spell",
  "copies",
  LAYERS_STEP,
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
  ...STATIC_CHECK_SCRIPTS.map((id) => scriptStep(id)),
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
    id: SCALE_SMOKE_STEP,
    command: "pnpm",
    args: ["--filter", "@codescan/e2e", "scale-smoke"],
    phase: PHASE_SCALE_SMOKE,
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

// Files the ESLint passes understand: the same set as the `lint-guard` glob in
// `lefthook.yml`. Anything else (documents, images) is never a linter input.
const CODE_EXTENSION = /\.(?:jsx?|[cm]?[jt]sx?)$/u;

// The types of the packages the branch touched and of their dependents, the same
// `origin/main` scope the tests use; the whole-repository `typecheck` belongs to
// `pnpm check:full`. A touched package also runs the two whole-tree steps whose net a
// scoped type check cannot see: `typecheck:tools`, because `tools` has no package of its
// own and the demo runtime imports the package sources directly, and `layers`, because
// the dependency rules span the tree. Without them a commit made outside the pre-commit
// hook (a rebase, a merge) could break `tools` or a package boundary unnoticed until the
// full set. With no package selected the branch changed no code, so the steps are left
// out and no filter ever matches nothing.
const TYPECHECK_CHANGED_ID = "typecheck:changed";
const PACKAGE_EDIT_STEPS = [TYPECHECK_CHANGED_ID, "typecheck:tools", LAYERS_STEP] as const;

export const typeAndLayerSteps = (affectedCount: number): readonly CheckStep[] =>
  affectedCount === 0 ? [] : PACKAGE_EDIT_STEPS.map((id) => scriptStep(id, FAST_TEST_PHASE));

// A fast push lints only the files the branch changed, through the staged variants of
// the scripts. The linter writes no repository files, so the steps share phase 3 with
// the tests. The whole-repository `format`, `spell`, `copies` and `unused` belong to
// the push fallback and `pnpm check:full`, like the other whole-repository static
// checks; `layers` is the one exception, see `typeAndLayerSteps`.
export const lintChangedSteps = (existingChangedFiles: readonly string[]): readonly CheckStep[] => {
  const codeFiles = existingChangedFiles.filter((path) => CODE_EXTENSION.test(path));
  if (codeFiles.length === 0) return [];
  return [
    {
      id: "lint:changed",
      command: "pnpm",
      args: ["lint:staged", ...codeFiles],
      phase: FAST_TEST_PHASE,
    },
    {
      id: "lint-guard:changed",
      command: "pnpm",
      args: ["lint:guard:staged", ...codeFiles],
      phase: FAST_TEST_PHASE,
    },
  ];
};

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

// Mutation testing takes minutes, so it runs only in `check:full`, which every merge
// requires. The whole-repository static scripts used to run in the pre-push hook before
// `check:push`; now they belong to this set, so the fallback push keeps the full cover.
const OUTSIDE_PUSH_STEPS = new Set(["mutation"]);
// After the build, test:ci runs alone before the other checks in the main phase.
// The runner also isolates typecheck and lint from the ordinary worker pool.
// The measured scale-smoke gets its own phase, and docs:diagrams runs alone in the
// last one: it renders in headless browsers into a temporary folder.
const PUSH_MAIN_PHASE = 3;
const PUSH_SCALE_PHASE = 4;
const PUSH_DOCS_PHASE = 5;
const PUSH_EARLY_PHASES = new Map([
  [DIAGRAMS_PREFLIGHT, 1],
  ["secrets:commits", 1],
  [COMMITS_STEP, 1],
  [BUILD_STEP, 2],
  [SCALE_SMOKE_STEP, PUSH_SCALE_PHASE],
  ["docs:diagrams", PUSH_DOCS_PHASE],
]);

const forPush = (step: CheckStep): CheckStep => ({
  ...step,
  phase: PUSH_EARLY_PHASES.get(step.id) ?? PUSH_MAIN_PHASE,
});

export const commitScanStep = (available: boolean): CheckStep => ({
  id: "secrets:commits",
  command: "node",
  args: [
    "tools/checks/secret-scan.ts",
    "--commits",
    "git",
    ".",
    "--no-banner",
    "--redact",
    "--exit-code",
    "1",
    available ? "--log-opts=origin/main..HEAD" : "--log-opts=HEAD",
  ],
  phase: 2,
});

export const pushCheckSteps = (
  full: readonly CheckStep[],
  available = true,
): readonly CheckStep[] =>
  full
    .filter((step) => !OUTSIDE_PUSH_STEPS.has(step.id))
    .map((step) => forPush(step.id === "secrets:full" ? commitScanStep(available) : step))
    // Put the exclusive test:ci step first in its phase, before the first pool batch.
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
