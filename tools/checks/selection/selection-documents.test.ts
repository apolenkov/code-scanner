import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

import { selectPushPlan } from "../selection.ts";
import {
  documentCheckSteps,
  FULL_CHECK_STEPS,
  fullCheckSteps,
  pushCheckSteps,
  REPOSITORY_TESTS_STEP,
  STATIC_CHECK_SCRIPTS,
  withPrivateIdentifiers,
} from "../steps.ts";
import {
  changedInput,
  fastPlan,
  fullReason,
  idsOf,
  REPOSITORY_ID,
  stepOf,
} from "./selection-test-support.ts";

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
    "typecheck:changed",
    "typecheck:tools",
    "layers",
    "lint:changed",
    "lint-guard:changed",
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
    "typecheck:changed",
    "typecheck:tools",
    "layers",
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
    "typecheck:changed",
    "typecheck:tools",
    "layers",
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
    "typecheck:changed",
    "typecheck:tools",
    "layers",
    "lint:changed",
    "lint-guard:changed",
    "test:changed:@codescan/report",
    "test:dependents:@codescan/cli",
  ]);
});

const outsidePush = new Set(["mutation"]);

test("the push set is the full set without mutation, the build alone before the rest", () => {
  const steps = pushCheckSteps(FULL_CHECK_STEPS);
  const expected = FULL_CHECK_STEPS.map((step) =>
    step.id === "secrets:full" ? "secrets:commits" : step.id,
  ).filter((id) => !outsidePush.has(id));
  expect(steps.map((step) => step.id).toSorted()).toEqual(expected.toSorted());
  // The static checks live in this set, not in the hook: the push keeps their cover.
  for (const id of STATIC_CHECK_SCRIPTS) expect(steps.map((step) => step.id)).toContain(id);
  expect(steps.filter((step) => step.phase === 2).map((step) => step.id)).toEqual(["build"]);
  expect(steps.find((step) => step.phase === 3)?.id).toBe("test:ci");
});

test("pushes restrict the history scan and keep the other full checks", () => {
  const steps = pushCheckSteps(FULL_CHECK_STEPS);
  for (const full of FULL_CHECK_STEPS.filter((step) => !outsidePush.has(step.id))) {
    if (full.id === "secrets:full") {
      expect(steps.find((step) => step.id === "secrets:commits")?.args).toContain(
        "--log-opts=origin/main..HEAD",
      );
      expect(full.args).toEqual(["tools/checks/secret-scan.ts"]);
    } else {
      const pushed = steps.find((step) => step.id === full.id);
      expect(pushed).toMatchObject({ command: full.command, args: full.args });
      expect(pushed?.env).toEqual(full.env);
    }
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
  // alone in phase 3, `dist/` and document consumers share phase 4, the measured scale-smoke
  // runs alone in phase 5 on a quiet pool, mutation runs alone last in phase 6.
  expect(FULL_CHECK_STEPS.map((step) => step.phase)).toEqual([
    1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 4, 4, 6, 2, 4, 2, 5,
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
  readFileSync(new URL(`../../../${name}`, import.meta.url), "utf8");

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
  expect(hook).toContain(
    "node tools/checks/secrets/staged-scan.ts staged git --pre-commit --staged",
  );
  const scan = readRepoText("tools/checks/secrets/staged-scan.ts");
  expect(scan).toContain("color.diff=false");
  expect(scan).toContain("stderr is not empty");
  expect(scan).toContain("--redact=100");
  expect(scan).not.toContain("--verbose");
  expect(hook).toContain('files: "echo lefthook.yml"');
});

test("the pre-push hook runs only `check:push`; the static checks live in its fallback set", () => {
  const push = readRepoText("lefthook.yml").split("pre-push:")[1] ?? "";
  // The hook is one job: `check:push` itself, no script-name static group before it.
  expect(push).not.toContain("node --run");
  expect(push).not.toMatch(/^ +- name: (?!check)/mu);
  expect(push).toContain("pnpm check:push --push-refs");
  // The fallback set keeps every static script, so no check was lost with the group.
  const steps = pushCheckSteps(FULL_CHECK_STEPS);
  for (const id of STATIC_CHECK_SCRIPTS) expect(steps.map((step) => step.id)).toContain(id);
});
