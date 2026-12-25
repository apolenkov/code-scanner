import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

import {
  affectedPackagesFor,
  directPackagesFor,
  type PushPlan,
  type SelectionInput,
  selectPushPlan,
} from "./selection.ts";
import {
  documentCheckSteps,
  FULL_CHECK_STEPS,
  fullCheckSteps,
  HOOK_SCRIPTS,
  pushCheckSteps,
  REPOSITORY_TESTS_STEP,
  withPrivateIdentifiers,
} from "./steps.ts";
import type { WorkspacePackage } from "./workspace.ts";

const packages: readonly WorkspacePackage[] = [
  {
    name: "@codescan/cli",
    dir: "apps/cli",
    dependencies: [
      "@codescan/core",
      "@codescan/detectors",
      "@codescan/history",
      "@codescan/report",
    ],
    hasTestScript: true,
    fileReadingTests: [],
  },
  {
    name: "@codescan/detectors",
    dir: "packages/detectors",
    dependencies: ["@codescan/core"],
    hasTestScript: true,
    fileReadingTests: [],
  },
  {
    name: "@codescan/report",
    dir: "packages/report",
    dependencies: ["@codescan/core"],
    hasTestScript: true,
    fileReadingTests: [],
  },
  {
    name: "@codescan/core",
    dir: "packages/core",
    dependencies: [],
    hasTestScript: true,
    fileReadingTests: [],
  },
  {
    name: "@codescan/ui",
    dir: "packages/ui",
    dependencies: ["react"],
    hasTestScript: false,
    fileReadingTests: [],
  },
];

const baseInput = (overrides: Partial<SelectionInput> = {}): SelectionInput => ({
  changedFiles: [],
  targetIsMain: false,
  originMainAvailable: true,
  packages,
  ...overrides,
});

const fastPlan = (pushPlan: PushPlan) => {
  if (pushPlan.kind !== "fast") {
    throw new Error(`expected fast plan, got full: ${pushPlan.reason}`);
  }
  return pushPlan;
};

const fullReason = (input: SelectionInput): string => {
  const plan = selectPushPlan(input);
  if (plan.kind !== "full") throw new Error("expected full plan");
  return plan.reason;
};

const changedInput = (changedFiles: readonly string[]): SelectionInput =>
  baseInput({ changedFiles });

const idsOf = (pushPlan: PushPlan): readonly string[] =>
  fastPlan(pushPlan).steps.map((step) => step.id);

const stepOf = (pushPlan: PushPlan, id: string) =>
  fastPlan(pushPlan).steps.find((step) => step.id === id);

const REPOSITORY_ID = "test:repository";

test("a leaf package change runs the commit checks, the repository gates and the related tests", () => {
  const changedFiles = ["packages/report/src/json/report-writer.ts"];
  const plan = fastPlan(selectPushPlan(changedInput(changedFiles)));
  expect(idsOf(plan)).toEqual([
    "secrets:commits",
    "commitlint:commits",
    REPOSITORY_ID,
    "test:changed:@codescan/report",
    "test:dependents:@codescan/cli",
  ]);
  expect(plan.directPackages).toEqual(["@codescan/report"]);
  expect(plan.dependentPackages).toEqual(["@codescan/cli"]);
});

test("the fast plan checks the new commits of the branch only", () => {
  const plan = fastPlan(
    selectPushPlan(changedInput(["packages/report/src/json/report-writer.ts"])),
  );
  expect(stepOf(plan, "secrets:commits")?.args).toEqual(
    expect.arrayContaining(["git", ".", "--log-opts=origin/main..HEAD"]),
  );
  expect(stepOf(plan, "commitlint:commits")?.args).toEqual([
    "exec",
    "commitlint",
    "--from",
    "origin/main",
    "--to",
    "HEAD",
  ]);
});

test("a changed dependent still runs its entire suite once", () => {
  const files = ["packages/core/src/index.ts", "packages/report/src/index.ts"];
  const plan = fastPlan(selectPushPlan(changedInput(files)));
  expect(stepOf(plan, "test:changed:@codescan/core")).toBeDefined();
  expect(stepOf(plan, "test:changed:@codescan/report")).toBeUndefined();
  expect(stepOf(plan, "test:dependents:@codescan/report")?.args).toEqual([
    "--dir",
    "packages/report",
    "run",
    "test",
  ]);
});

test("tests of the changed package and its dependents use the right scopes", () => {
  const plan = fastPlan(
    selectPushPlan(changedInput(["packages/core/src/domain/finding/finding.ts"])),
  );
  expect(plan.directPackages).toEqual(["@codescan/core"]);
  expect(plan.dependentPackages).toEqual([
    "@codescan/cli",
    "@codescan/detectors",
    "@codescan/report",
  ]);
  expect(stepOf(plan, "test:changed:@codescan/report")).toBeUndefined();
  expect(stepOf(plan, "test:dependents:@codescan/cli")?.args).toEqual([
    "--dir",
    "apps/cli",
    "run",
    "test",
  ]);
  const dependents = plan.steps.filter((step) => step.id.startsWith("test:dependents:"));
  expect(dependents.flatMap((step) => step.args)).not.toContain("--changed");
});

test.each(["packages/report/src/assets/schema.json", "packages/report/src/x.ts"])(
  "tests that open files run when %s changes",
  (path) => {
    const withReaders = packages.map((pkg) =>
      pkg.name === "@codescan/report"
        ? { ...pkg, fileReadingTests: ["src/json/report-writer.test.ts"] }
        : pkg,
    );
    const plan = fastPlan(selectPushPlan({ ...changedInput([path]), packages: withReaders }));
    expect(stepOf(plan, "test:files:@codescan/report")).toEqual({
      id: "test:files:@codescan/report",
      command: "pnpm",
      args: [
        "--dir",
        "packages/report",
        "exec",
        "vitest",
        "related",
        "src/json/report-writer.test.ts",
        "--run",
      ],
      phase: 3,
    });
  },
);

test("a package without tests reports skipped test steps", () => {
  const plan = fastPlan(selectPushPlan(changedInput(["packages/ui/src/lib.ts"])));
  expect(stepOf(plan, "test:changed:@codescan/ui")?.skipReason).toBe("package has no test script");
  const withUiDependent = packages.map((pkg) =>
    pkg.name === "@codescan/ui" ? { ...pkg, dependencies: ["@codescan/report"] } : pkg,
  );
  const dependentPlan = fastPlan(
    selectPushPlan({ ...changedInput(["packages/report/src/x.ts"]), packages: withUiDependent }),
  );
  expect(stepOf(dependentPlan, "test:dependents:@codescan/ui")?.skipReason).toBe(
    "package has no test script",
  );
});

test("deleted source paths still mark their package as affected", () => {
  expect(directPackagesFor(["packages/core/src/old.ts"], packages)).toEqual(["@codescan/core"]);
});

test("empty changed files still run the commit checks", () => {
  const plan = selectPushPlan(baseInput());
  expect(idsOf(plan)).toContain("secrets:commits");
  expect(idsOf(plan)).toContain("commitlint:commits");
  expect(stepOf(plan, "secrets:commits")?.skipReason).toBeUndefined();
});

test("affected packages follow transitive dependencies", () => {
  expect(affectedPackagesFor(["packages/core/src/index.ts"], packages).toSorted()).toEqual([
    "@codescan/cli",
    "@codescan/core",
    "@codescan/detectors",
    "@codescan/report",
  ]);
});

test.each([
  ["push to main", baseInput({ targetIsMain: true }), /push targets main/u],
  ["missing origin/main", baseInput({ originMainAvailable: false }), /origin\/main/u],
  ["git error", baseInput({ gitError: "no merge base" }), /git comparison failed: no merge base/u],
])("%s forces full checks", (_label, input, pattern) => {
  expect(fullReason(input)).toMatch(pattern);
});

const COMMIT_CHECK_IDS = ["secrets:commits", "commitlint:commits"];
const DOC_CHECK_IDS = [
  "docs:diagrams-preflight",
  "spec:check",
  "repo:lint",
  "docs:links",
  "test:documents",
];
const COMMIT_AND_DOC_IDS = [...COMMIT_CHECK_IDS, ...DOC_CHECK_IDS];

test.each([
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "lefthook.yml",
  "tsconfig.base.json",
  "eslint.config.ts",
  "tools/docs/docs-diagrams.ts",
  "packages/report/package.json",
  "packages/report/tsconfig.json",
  "packages/report/vitest.config.ts",
  "apps/cli/vitest.config.ts",
  ".github/workflows/ci.yml",
])("%s forces full checks with a printed path", (path) => {
  expect(fullReason(changedInput([path]))).toContain(path);
});

test("config and check fixtures with mixed src changes still force full", () => {
  expect(
    fullReason(changedInput(["apps/cli/src/main.ts", "tools/docs/docs-en.ts", "README.md"])),
  ).toContain("tools/docs/docs-en.ts");
});

test("paths outside known package src are refused", () => {
  expect(fullReason(changedInput(["packages/unknown/src/a.ts"]))).toContain(
    "packages/unknown/src/a.ts",
  );
  expect(fullReason(changedInput(["packages/report/other/a.ts"]))).toContain(
    "packages/report/other/a.ts",
  );
});

test("a long refusal list is truncated to ten paths", () => {
  const paths = Array.from({ length: 12 }, (_, index) => `tools/file-${String(index)}.ts`);
  const reason = fullReason(changedInput(paths));
  expect(reason).toContain("tools/file-9.ts");
  expect(reason).not.toContain("tools/file-10.ts");
});

test.each([
  "README.md",
  "docs/guides/usage.md",
  "docs/images/architecture.svg",
  "docs/gif/overview.gif",
  "packages/report/readme.md",
])(
  "a change to %s runs the commit, document and repository checks and selects no package",
  (path) => {
    const plan = fastPlan(selectPushPlan(changedInput([path])));
    expect(idsOf(plan)).toEqual([...COMMIT_AND_DOC_IDS, REPOSITORY_ID]);
    expect(plan.directPackages).toEqual([]);
    expect(plan.dependentPackages).toEqual([]);
  },
);

test("documents mixed with a source change still scope tests to that package", () => {
  const plan = fastPlan(
    selectPushPlan(changedInput(["packages/report/src/index.ts", "README.md", "docs/a.md"])),
  );
  expect(plan.directPackages).toEqual(["@codescan/report"]);
  expect(plan.steps.map((step) => step.id)).toEqual([
    ...COMMIT_AND_DOC_IDS,
    REPOSITORY_ID,
    "test:changed:@codescan/report",
    "test:dependents:@codescan/cli",
  ]);
});

// Any path inside package `src` selects its package, documents and images
// included: a test may read such a file as data, like the Pi adapter loading
// its bundled skill files, and `docs:links` crawls documents anyway, so the
// tests and the document checks run together.
test.each([
  "packages/detectors/src/pi/notes.md",
  "packages/detectors/src/pi/diagram.svg",
  "packages/detectors/src/pi/code-secret-scan.md",
])("a new document %s inside package src selects its package tests", (path) => {
  const plan = fastPlan(selectPushPlan(changedInput([path])));
  expect(plan.directPackages).toEqual(["@codescan/detectors"]);
  expect(idsOf(plan)).toEqual([
    ...COMMIT_AND_DOC_IDS,
    REPOSITORY_ID,
    "test:changed:@codescan/detectors",
    "test:dependents:@codescan/cli",
  ]);
});

test("a document in a test data folder inside src selects its package and adds document checks", () => {
  const plan = fastPlan(
    selectPushPlan(changedInput(["packages/report/src/__snapshots__/report.md"])),
  );
  expect(plan.directPackages).toEqual(["@codescan/report"]);
  expect(idsOf(plan)).toEqual([
    ...COMMIT_AND_DOC_IDS,
    REPOSITORY_ID,
    "test:changed:@codescan/report",
    "test:dependents:@codescan/cli",
  ]);
});

// The demo corpus is test data: the agw chunking and batch tests and the
// demo-fixture tests read these files, so editing one is a test input change.
test.each([
  "docs/evidence/scanner-comparison.md",
  "packages/e2e/fixtures/corpus.md",
  "examples/demo-repo/README.md",
  "examples/demo-repo/notes/long-mixed-notes.md",
  "examples/demo-fixes/notes/decision-notes.md",
])("a test input %s outside package src forces full checks", (path) => {
  expect(fullReason(changedInput([path]))).toContain(path);
});

test("a document change adds the document steps of the full set unchanged", () => {
  const plan = fastPlan(selectPushPlan(changedInput(["openspec/specs/repository-checks/spec.md"])));
  const documentSteps = documentCheckSteps();
  const afterCommits = plan.steps.slice(COMMIT_CHECK_IDS.length);
  expect(afterCommits.slice(0, documentSteps.length)).toEqual([...documentSteps]);
  for (const id of ["docs:diagrams-preflight", "spec:check", "repo:lint", "docs:links"]) {
    const full = FULL_CHECK_STEPS.find((step) => step.id === id);
    expect(stepOf(plan, id)).toEqual(full);
  }
});

test("the document checks run the tests that read documents, folder-wide", () => {
  const step = documentCheckSteps().find((item) => item.id === "test:documents");
  // Whole folders instead of a file list: a new test that reads a document
  // cannot be forgotten in a hand-kept list.
  expect(step).toMatchObject({
    command: "pnpm",
    args: [
      "exec",
      "vitest",
      "run",
      "--config",
      "tools/vitest.config.ts",
      "tools/docs",
      "tools/release",
      "tools/lint/spell.test.ts",
      "--testTimeout=30000",
    ],
  });
});

test("every fast push runs the repository gates, which read the tracked code", () => {
  expect(REPOSITORY_TESTS_STEP).toMatchObject({
    id: REPOSITORY_ID,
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
  });
  for (const files of [
    ["packages/report/src/index.ts"],
    ["README.md"],
    ["packages/report/src/assets/new.md", "packages/report/src/assets/new.svg"],
  ]) {
    expect(idsOf(selectPushPlan(changedInput(files)))).toContain(REPOSITORY_ID);
  }
});

test("a source-only change adds no document steps and still runs the repository gates", () => {
  const ids = idsOf(selectPushPlan(changedInput(["packages/report/src/index.ts"])));
  expect(ids).toEqual([
    ...COMMIT_CHECK_IDS,
    REPOSITORY_ID,
    "test:changed:@codescan/report",
    "test:dependents:@codescan/cli",
  ]);
});

const outsidePush = new Set(["mutation", ...HOOK_SCRIPTS]);

test("the push set is the full set without mutation and the hook scripts, in three phases", () => {
  const steps = pushCheckSteps(FULL_CHECK_STEPS);
  const expected = FULL_CHECK_STEPS.map((step) => step.id).filter((id) => !outsidePush.has(id));
  expect(steps.map((step) => step.id).toSorted()).toEqual(expected.toSorted());
  expect(steps.filter((step) => step.phase === 2).map((step) => step.id)).toEqual(["build"]);
  expect(steps.find((step) => step.phase === 3)?.id).toBe("test:ci");
});

test("the push set runs each step as check:full does, only in parallel", () => {
  const steps = pushCheckSteps(FULL_CHECK_STEPS);
  for (const full of FULL_CHECK_STEPS.filter((step) => !outsidePush.has(step.id))) {
    const pushed = steps.find((step) => step.id === full.id);
    expect(pushed).toMatchObject({ command: full.command, args: full.args });
    expect(pushed?.env).toEqual(full.env);
  }
});

test("full steps retain every previous check, independent ones sharing a phase", () => {
  expect(FULL_CHECK_STEPS.map((step) => step.id)).toEqual([
    "docs:diagrams-preflight",
    "secrets:full",
    "commitlint:commits",
    "audit:dependencies",
    "standards:verify",
    "ls-lint",
    "format",
    "spell",
    "copies",
    "layers",
    "unused",
    "typecheck",
    "lint",
    "spec:check",
    "repo:lint",
    "build",
    "cli:smoke",
    "test:ci",
    "mutation",
    "docs:links",
    "docs:diagrams",
    "docs:lychee-online",
    "e2e:scale-smoke",
  ]);
  // Phases in the id order above: preflight alone, read-only steps share phase 2, the build runs
  // alone in phase 3, `dist/` and document consumers share phase 4, mutation runs alone last.
  expect(FULL_CHECK_STEPS.map((step) => step.phase)).toEqual([
    1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 4, 4, 5, 2, 4, 2, 4,
  ]);
});

test("the full test step keeps the optional private-list requirement", () => {
  expect(FULL_CHECK_STEPS.find((step) => step.id === "test:ci")?.env).toBeUndefined();
  expect(fullCheckSteps(true).find((step) => step.id === "test:ci")?.env).toEqual({
    CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS: "1",
  });
  expect(fullCheckSteps(false)).toBe(FULL_CHECK_STEPS);
});

test("the repository tests get the private list, because they hold the stop-list test", () => {
  const path = "/lists/private names.json";
  const steps = withPrivateIdentifiers(
    [REPOSITORY_TESTS_STEP, ...documentCheckSteps()],
    true,
    path,
  );
  expect(steps.filter((step) => step.env !== undefined).map((step) => step.id)).toEqual([
    REPOSITORY_ID,
  ]);
  expect(steps.find((step) => step.id === REPOSITORY_ID)?.env).toEqual({
    CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS: "1",
    CODESCAN_PRIVATE_IDENTIFIERS: path,
  });
});

test("the full test step forwards an explicit private-list path", () => {
  const path = "/lists/private names.json";
  expect(fullCheckSteps(false, true, path).find((step) => step.id === "test:ci")?.env).toEqual({
    CODESCAN_PRIVATE_IDENTIFIERS: path,
  });
  expect(fullCheckSteps(true, true, path).find((step) => step.id === "test:ci")?.env).toEqual({
    CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS: "1",
    CODESCAN_PRIVATE_IDENTIFIERS: path,
  });
  expect(fullCheckSteps(false, true, "  ")).toBe(FULL_CHECK_STEPS);
});

test("without origin/main the full commitlint step checks the last commit", () => {
  const step = fullCheckSteps(false, false).find((item) => item.id === "commitlint:commits");
  expect(step?.args).toEqual(["exec", "commitlint", "--last"]);
  expect(
    fullCheckSteps(false, true).find((item) => item.id === "commitlint:commits")?.args,
  ).toEqual(["exec", "commitlint", "--from", "origin/main", "--to", "HEAD"]);
});

const readRepoText = (name: string): string =>
  readFileSync(new URL(`../../${name}`, import.meta.url), "utf8");

test("the lint script runs both ESLint passes and the folder size check", () => {
  const manifest = JSON.parse(readRepoText("package.json")) as {
    readonly scripts: Readonly<Record<string, string>>;
  };
  // Nothing else runs the second pass and the size check on the whole repository.
  expect(manifest.scripts.lint?.split(" && ")).toEqual([
    "pnpm lint:eslint",
    "pnpm lint:guard",
    "pnpm structure:size",
  ]);
});

test("package scripts share the runner and lefthook routes pushes through it", () => {
  const manifest = JSON.parse(readRepoText("package.json")) as {
    readonly scripts: Readonly<Record<string, string>>;
  };
  expect(manifest.scripts["check:push"]).toBe("node tools/checks/check-push.ts");
  expect(manifest.scripts["check:full"]).toBe("node tools/checks/check-push.ts --full");
  const hook = readRepoText("lefthook.yml");
  expect(hook).toContain('pnpm check:push --push-refs "$push_refs"');
  expect(hook).toContain("use_stdin: true");
  expect(hook).toContain("run: gitleaks git --pre-commit --staged --no-banner --redact");
  expect(hook).toContain('files: "echo lefthook.yml"');
});

test("the pre-push hook runs exactly the scripts that check:push leaves out, before it", () => {
  const push = readRepoText("lefthook.yml").split("pre-push:")[1] ?? "";
  // The static jobs sit inside a parallel group, so any space indentation matches here.
  const scripts = Array.from(
    push.matchAll(/^ +files: echo lefthook\.yml\n +run: ": \{files\} && node --run (\S+)"$/gmu),
    ([, name]) => name,
  );
  expect(scripts).toEqual(HOOK_SCRIPTS);
  expect(push.lastIndexOf("node --run ")).toBeLessThan(push.indexOf("name: check"));
});
