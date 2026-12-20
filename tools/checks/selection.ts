import { type CheckStep, ESLINT_FAST_ARGS, ESLINT_GUARD_FAST_ARGS } from "./steps.ts";
import type { WorkspacePackage } from "./workspace.ts";

export interface SelectionInput {
  readonly changedFiles: readonly string[];
  readonly existingFiles: readonly string[];
  readonly targetIsMain: boolean;
  readonly originMainAvailable: boolean;
  readonly gitError?: string;
  readonly packages: readonly WorkspacePackage[];
}

export interface FullPlan {
  readonly kind: "full";
  readonly reason: string;
}

export interface FastPlan {
  readonly kind: "fast";
  readonly affectedPackages: readonly string[];
  readonly directPackages: readonly string[];
  readonly dependentPackages: readonly string[];
  readonly steps: readonly CheckStep[];
}

export type PushPlan = FullPlan | FastPlan;

const MAX_REPORTED_PATHS = 10;
const ESLINT_FILE = /\.(?:[cm]?[jt]sx?)$/u;
const SPELL_FILE = /\.(?:[cm]?tsx?|[cm]?jsx?|md)$/u;

const isInsidePackageSource = (path: string, packages: readonly WorkspacePackage[]): boolean =>
  packages.some((pkg) => path.startsWith(`${pkg.dir}/src/`));

const fallbackReasonForFiles = (
  changedFiles: readonly string[],
  packages: readonly WorkspacePackage[],
): string | undefined => {
  const refused = changedFiles.filter((path) => !isInsidePackageSource(path, packages));
  if (refused.length === 0) return undefined;
  const listed = refused.slice(0, MAX_REPORTED_PATHS).join(", ");
  return `changed paths outside package src: ${listed}`;
};

const packagesTouchedBy = (
  changedFiles: readonly string[],
  packages: readonly WorkspacePackage[],
): readonly WorkspacePackage[] =>
  packages.filter((pkg) =>
    changedFiles.some((path) => path === pkg.dir || path.startsWith(`${pkg.dir}/`)),
  );

export const directPackagesFor = (
  changedFiles: readonly string[],
  packages: readonly WorkspacePackage[],
): readonly string[] => packagesTouchedBy(changedFiles, packages).map((pkg) => pkg.name);

export const affectedPackagesFor = (
  changedFiles: readonly string[],
  packages: readonly WorkspacePackage[],
): readonly string[] => {
  const affected = new Set(directPackagesFor(changedFiles, packages));
  const nextDependents = (frontier: readonly string[]): readonly string[] =>
    packages
      .filter(
        (pkg) =>
          !affected.has(pkg.name) &&
          pkg.dependencies.some((dependency) => frontier.includes(dependency)),
      )
      .map((pkg) => pkg.name);
  let frontier: readonly string[] = [...affected];
  while (frontier.length > 0) {
    frontier = nextDependents(frontier);
    for (const name of frontier) affected.add(name);
  }
  return packages.filter((pkg) => affected.has(pkg.name)).map((pkg) => pkg.name);
};

export const fullFallbackReason = (input: SelectionInput): string | undefined => {
  if (input.targetIsMain) return "push targets main";
  if (!input.originMainAvailable) return "origin/main is not available";
  if (input.gitError !== undefined) return `git comparison failed: ${input.gitError}`;
  return fallbackReasonForFiles(input.changedFiles, input.packages);
};

const withSkip = (step: CheckStep, skipReason: string | undefined): CheckStep =>
  skipReason === undefined ? step : { ...step, skipReason };

const isSpellExcluded = (path: string): boolean =>
  path === "README.ru.md" || path.endsWith("/README.ru.md");

const spellFiles = (files: readonly string[]): readonly string[] =>
  files.filter((path) => SPELL_FILE.test(path) && !isSpellExcluded(path));

const formatStep = (existingFiles: readonly string[]): CheckStep =>
  withSkip(
    {
      id: "format:changed",
      command: "pnpm",
      args: ["exec", "prettier", "--check", "--ignore-unknown", ...existingFiles],
      phase: 2,
    },
    existingFiles.length === 0 ? "no changed files to format" : undefined,
  );

const eslintSteps = (scriptFiles: readonly string[]): readonly CheckStep[] => {
  const skipReason = scriptFiles.length === 0 ? "no changed script files" : undefined;
  return [
    withSkip(
      {
        id: "lint:eslint:changed",
        command: "pnpm",
        args: [...ESLINT_FAST_ARGS, ...scriptFiles],
        phase: 2,
      },
      skipReason,
    ),
    withSkip(
      {
        id: "lint:guard:changed",
        command: "pnpm",
        args: [...ESLINT_GUARD_FAST_ARGS, ...scriptFiles],
        phase: 2,
      },
      skipReason,
    ),
  ];
};

const spellStep = (wordsFiles: readonly string[]): CheckStep =>
  withSkip(
    {
      id: "spell:changed",
      command: "pnpm",
      args: [
        "exec",
        "cspell",
        "--no-progress",
        "--no-summary",
        "--no-must-find-files",
        ...wordsFiles,
      ],
      phase: 2,
    },
    wordsFiles.length === 0 ? "no changed spell-checked files" : undefined,
  );

const typecheckStep = (affectedPackages: readonly string[]): CheckStep =>
  withSkip(
    {
      id: "typecheck:affected",
      command: "pnpm",
      args: [...affectedPackages.map((name) => `--filter=${name}`), "run", "typecheck"],
      phase: 2,
    },
    affectedPackages.length === 0 ? "no affected packages" : undefined,
  );

const commitSteps = (): readonly CheckStep[] => [
  {
    id: "secrets:commits",
    command: "gitleaks",
    args: [
      "git",
      ".",
      "--no-banner",
      "--redact",
      "--exit-code",
      "1",
      "--log-opts=origin/main..HEAD",
    ],
    phase: 2,
  },
  {
    id: "commitlint:commits",
    command: "pnpm",
    args: ["exec", "commitlint", "--from", "origin/main", "--to", "HEAD"],
    phase: 2,
  },
];

const checkSteps = (
  existingFiles: readonly string[],
  affectedPackages: readonly string[],
): readonly CheckStep[] => {
  const scriptFiles = existingFiles.filter((path) => ESLINT_FILE.test(path));
  const wordsFiles = spellFiles(existingFiles);
  return [
    formatStep(existingFiles),
    ...eslintSteps(scriptFiles),
    spellStep(wordsFiles),
    typecheckStep(affectedPackages),
    ...commitSteps(),
  ];
};

const directTestSteps = (directPackages: readonly WorkspacePackage[]): readonly CheckStep[] =>
  directPackages.flatMap((pkg) => {
    const changedStep = withSkip(
      {
        id: `test:changed:${pkg.name}`,
        command: "pnpm",
        args: ["--dir", pkg.dir, "run", "test", "--changed", "origin/main"],
        phase: 3,
      },
      pkg.hasTestScript ? undefined : "package has no test script",
    );
    if (!pkg.hasTestScript || pkg.fileReadingTests.length === 0) return [changedStep];
    return [
      changedStep,
      {
        id: `test:files:${pkg.name}`,
        command: "pnpm",
        args: ["--dir", pkg.dir, "exec", "vitest", "related", ...pkg.fileReadingTests, "--run"],
        phase: 3,
      },
    ];
  });

const dependentTestSteps = (
  dependentPackages: readonly string[],
  packages: readonly WorkspacePackage[],
): readonly CheckStep[] =>
  dependentPackages.flatMap((name) => {
    const pkg = packages.find((candidate) => candidate.name === name);
    if (pkg === undefined) return [];
    return [
      withSkip(
        {
          id: `test:dependents:${pkg.name}`,
          command: "pnpm",
          args: ["--dir", pkg.dir, "run", "test"],
          phase: 3,
        },
        pkg.hasTestScript ? undefined : "package has no test script",
      ),
    ];
  });

export const selectPushPlan = (input: SelectionInput): PushPlan => {
  const reason = fullFallbackReason(input);
  if (reason !== undefined) return { kind: "full", reason };
  const direct = packagesTouchedBy(input.changedFiles, input.packages);
  const directPackages = direct.map((pkg) => pkg.name);
  const affectedPackages = affectedPackagesFor(input.changedFiles, input.packages);
  const affected = new Set(affectedPackages);
  const dependentPackages = input.packages
    .filter((pkg) => pkg.dependencies.some((name) => affected.has(name)))
    .map((pkg) => pkg.name);
  const changedOnly = direct.filter((pkg) => !dependentPackages.includes(pkg.name));
  return {
    kind: "fast",
    affectedPackages,
    directPackages,
    dependentPackages,
    steps: [
      ...checkSteps(input.existingFiles, affectedPackages),
      ...directTestSteps(changedOnly),
      ...dependentTestSteps(dependentPackages, input.packages),
    ],
  };
};
