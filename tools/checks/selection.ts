import {
  type CheckStep,
  documentCheckSteps,
  lintChangedSteps,
  REPOSITORY_TESTS_STEP,
  typeAndLayerSteps,
} from "./steps.ts";
import type { WorkspacePackage } from "./workspace.ts";

export interface SelectionInput {
  readonly scanHistory?: boolean;
  readonly changedFiles: readonly string[];
  /**
   * The changed files that still exist on disk. The linter of the fast plan takes a file
   * list, so deleted paths must stay out of it; when omitted, `changedFiles` stands.
   */
  readonly existingChangedFiles?: readonly string[];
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

const MAX_REPORTED_PATHS = 10;

// Outside a package `src`, documents and images cannot change what a package
// does: they never select a package or its dependents, and their edit adds
// only the light document checks. Inside a package `src` every path selects
// its package, see `packagesTouchedBy`.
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

// Documents outside package `src` that a test reads as data, found by searching
// the code: the recall comparison parses the evidence table. Such a file is a
// test input, not a document, so outside `src` it forces the full set. A file
// inside `src` needs no listing: every path there selects its package already.
const TEST_READ_DOCUMENTS: ReadonlySet<string> = new Set([
  "docs/evidence/scanner-comparison.md", // packages/e2e/src/recall/recall-compare-doc.test.ts
]);

// Folders that hold test data: a document there belongs to a test, not to readers.
// The demo corpora are inputs of the agw chunking and batch tests and of the
// demo-fixture tests, so a document inside one is a test input, never a document.
const TEST_DATA_FOLDERS: ReadonlySet<string> = new Set([
  "fixtures",
  "__fixtures__",
  "testdata",
  "snapshots",
  "__snapshots__",
  "demo-repo",
  "demo-fixes",
]);

const isDocumentOrImage = (path: string): boolean =>
  DOC_AND_IMAGE_SUFFIXES.some((suffix) => path.endsWith(suffix)) &&
  !TEST_READ_DOCUMENTS.has(path) &&
  !path.split("/").some((segment) => TEST_DATA_FOLDERS.has(segment));

const isInsidePackageSource = (path: string, packages: readonly WorkspacePackage[]): boolean =>
  packages.some((pkg) => path.startsWith(`${pkg.dir}/src/`));

// Everything that is not a document and lives outside package `src` can change
// any check: settings, the lockfile, `tools/`, hooks, `.github` and scripts
// widen the run to the full set, and the printed reason lists the paths.
const fallbackReasonForFiles = (
  changedFiles: readonly string[],
  packages: readonly WorkspacePackage[],
): string | undefined => {
  const refused = changedFiles.filter(
    (path) => !isDocumentOrImage(path) && !isInsidePackageSource(path, packages),
  );
  if (refused.length === 0) return undefined;
  const listed = refused.slice(0, MAX_REPORTED_PATHS).join(", ");
  return `changed paths outside package src: ${listed}`;
};

// Every path inside a package `src` selects the package, documents and images
// included: a test may read such a file as data, so a new one cannot slip
// through a fast push without its package tests.
const packagesTouchedBy = (
  changedFiles: readonly string[],
  packages: readonly WorkspacePackage[],
): readonly WorkspacePackage[] =>
  packages.filter((pkg) => changedFiles.some((path) => path.startsWith(`${pkg.dir}/src/`)));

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

// A branch push stays fast while it changes package sources, documents and images
// only. Main, a missing comparison base, a failed Git read or any other path
// widen it to the full set; long checks keep their homes in `pnpm check`, `pnpm
// check:full`, the `main` push set and CI.
export const fullFallbackReason = (input: SelectionInput): string | undefined => {
  if (input.targetIsMain) return "push targets main";
  if (!input.originMainAvailable) return "origin/main is not available";
  if (input.gitError !== undefined) return `git comparison failed: ${input.gitError}`;
  return fallbackReasonForFiles(input.changedFiles, input.packages);
};

const withSkip = (step: CheckStep, skipReason: string | undefined): CheckStep =>
  skipReason === undefined ? step : { ...step, skipReason };

const commitSteps = (history = false): readonly CheckStep[] => [
  {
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
      history ? "--log-opts=HEAD" : "--log-opts=origin/main..HEAD",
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

// A document, image or `openspec/` edit adds the light document checks: the same
// steps the full set runs, taken from `steps.ts`, so their commands live once.
// A document inside a package `src` counts too: it selects its package for the
// tests and `docs:links` crawls it, so both the tests and the document checks run.
const isDocumentInsidePackageSource = (
  path: string,
  packages: readonly WorkspacePackage[],
): boolean =>
  DOC_AND_IMAGE_SUFFIXES.some((suffix) => path.endsWith(suffix)) &&
  isInsidePackageSource(path, packages);

const needsDocumentChecks = (
  changedFiles: readonly string[],
  packages: readonly WorkspacePackage[],
): boolean =>
  changedFiles.some(
    (path) =>
      isDocumentOrImage(path) ||
      path.startsWith("openspec/") ||
      isDocumentInsidePackageSource(path, packages),
  );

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
      ...commitSteps(input.scanHistory),
      ...(needsDocumentChecks(input.changedFiles, input.packages) ? documentCheckSteps() : []),
      // The `tools/repository` gates read the tracked code, so every fast push runs them.
      REPOSITORY_TESTS_STEP,
      // Types and lint scope to the touched parts, plus the whole-tree steps a touched
      // package can break outside itself (`typecheck:tools`, `layers`), phase 3 like the
      // tests, so the pool starts them while the package tests are still running.
      ...typeAndLayerSteps(affected.size),
      ...lintChangedSteps(input.existingChangedFiles ?? input.changedFiles),
      ...directTestSteps(changedOnly),
      ...dependentTestSteps(dependentPackages, input.packages),
    ],
  };
};
