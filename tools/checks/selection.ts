import type { CheckStep } from "./steps.ts";
import type { WorkspacePackage } from "./workspace.ts";

export interface SelectionInput {
  readonly changedFiles: readonly string[];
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
  readonly directPackages: readonly string[];
  readonly dependentPackages: readonly string[];
  readonly steps: readonly CheckStep[];
}

export type PushPlan = FullPlan | FastPlan;

// Documents and images cannot change what a package does, so they never select a
// package or its dependents for the fast test run, wherever they live in the tree.
const DOC_AND_IMAGE_SUFFIXES = [
  ".md",
  ".markdown",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".webp",
  ".ico",
] as const;

const selectableFiles = (changedFiles: readonly string[]): readonly string[] =>
  changedFiles.filter((path) => !DOC_AND_IMAGE_SUFFIXES.some((suffix) => path.endsWith(suffix)));

const packagesTouchedBy = (
  changedFiles: readonly string[],
  packages: readonly WorkspacePackage[],
): readonly WorkspacePackage[] => {
  const files = selectableFiles(changedFiles);
  return packages.filter((pkg) =>
    files.some((path) => path === pkg.dir || path.startsWith(`${pkg.dir}/`)),
  );
};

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

// A branch push stays fast whatever paths changed: only main, a missing comparison
// base or a failed Git read widen it. Long checks live in `pnpm check`, `pnpm
// check:full`, the `main` push set and CI, so settings, `tools/` and documents no
// longer select the tests of every package here.
export const fullFallbackReason = (input: SelectionInput): string | undefined => {
  if (input.targetIsMain) return "push targets main";
  if (!input.originMainAvailable) return "origin/main is not available";
  if (input.gitError !== undefined) return `git comparison failed: ${input.gitError}`;
  return undefined;
};

const withSkip = (step: CheckStep, skipReason: string | undefined): CheckStep =>
  skipReason === undefined ? step : { ...step, skipReason };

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
  const affected = new Set(affectedPackagesFor(input.changedFiles, input.packages));
  const dependentPackages = input.packages
    .filter((pkg) => pkg.dependencies.some((name) => affected.has(name)))
    .map((pkg) => pkg.name);
  const changedOnly = direct.filter((pkg) => !dependentPackages.includes(pkg.name));
  return {
    kind: "fast",
    directPackages,
    dependentPackages,
    steps: [
      ...commitSteps(),
      ...directTestSteps(changedOnly),
      ...dependentTestSteps(dependentPackages, input.packages),
    ],
  };
};
