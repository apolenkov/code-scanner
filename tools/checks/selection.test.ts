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
  ESLINT_FAST_ARGS,
  ESLINT_GUARD_FAST_ARGS,
  FULL_CHECK_STEPS,
  fullCheckSteps,
  pushCheckSteps,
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
  existingFiles: [],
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
  baseInput({ changedFiles, existingFiles: changedFiles });

const idsOf = (pushPlan: PushPlan): readonly string[] =>
  fastPlan(pushPlan).steps.map((step) => step.id);

const stepOf = (pushPlan: PushPlan, id: string) =>
  fastPlan(pushPlan).steps.find((step) => step.id === id);

test("a leaf package change runs related tests and all affected checks", () => {
  const changedFiles = ["packages/report/src/json/report-writer.ts"];
  const plan = fastPlan(selectPushPlan(changedInput(changedFiles)));
  expect(idsOf(plan)).toEqual([
    "format:changed",
    "lint:eslint:changed",
    "lint:guard:changed",
    "spell:changed",
    "typecheck:affected",
    "secrets:commits",
    "commitlint:commits",
    "test:changed:@codescan/report",
    "test:dependents:@codescan/cli",
  ]);
  expect(plan.affectedPackages).toEqual(["@codescan/cli", "@codescan/report"]);
  expect(plan.directPackages).toEqual(["@codescan/report"]);
  expect(plan.dependentPackages).toEqual(["@codescan/cli"]);
  expect(stepOf(plan, "format:changed")?.args).toEqual(expect.arrayContaining(changedFiles));
});

test("the fast plan carries changed file arguments and filters", () => {
  const changedFiles = ["packages/report/src/json/report-writer.ts"];
  const plan = fastPlan(selectPushPlan(changedInput(changedFiles)));
  expect(stepOf(plan, "lint:eslint:changed")?.args).toEqual(
    expect.arrayContaining([...ESLINT_FAST_ARGS, ...changedFiles]),
  );
  expect(stepOf(plan, "lint:guard:changed")?.args).toEqual(
    expect.arrayContaining([...ESLINT_GUARD_FAST_ARGS, ...changedFiles]),
  );
  expect(stepOf(plan, "typecheck:affected")?.args).toEqual(
    expect.arrayContaining(["--filter=@codescan/cli", "--filter=@codescan/report"]),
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
  const plan = fastPlan(selectPushPlan(changedInput(["packages/core/src/domain/finding.ts"])));
  expect(plan.affectedPackages).toEqual([
    "@codescan/cli",
    "@codescan/detectors",
    "@codescan/report",
    "@codescan/core",
  ]);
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
  const plan = selectPushPlan({
    ...changedInput(["packages/report/src/old.ts"]),
    existingFiles: [],
  });
  expect(stepOf(plan, "format:changed")?.skipReason).toBe("no changed files to format");
  expect(stepOf(plan, "lint:eslint:changed")?.skipReason).toBe("no changed script files");
  expect(stepOf(plan, "spell:changed")?.skipReason).toBe("no changed spell-checked files");
});

test("empty changed files still run the commit checks", () => {
  const plan = selectPushPlan(baseInput());
  expect(idsOf(plan)).toContain("secrets:commits");
  expect(idsOf(plan)).toContain("commitlint:commits");
  expect(stepOf(plan, "secrets:commits")?.skipReason).toBeUndefined();
  expect(stepOf(plan, "typecheck:affected")?.skipReason).toBe("no affected packages");
});

test("unrelated spell-checked and script files are filtered by extension", () => {
  const files = ["packages/report/src/README.ru.md", "packages/report/src/data.bin"];
  const plan = selectPushPlan({ ...changedInput(files), existingFiles: files });
  expect(stepOf(plan, "lint:eslint:changed")?.skipReason).toBe("no changed script files");
  expect(stepOf(plan, "spell:changed")?.args).not.toContain("packages/report/src/README.ru.md");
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

test.each([
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "lefthook.yml",
  "tsconfig.base.json",
  "eslint.config.ts",
  "README.md",
  "CONTRIBUTING.md",
  "docs/usage.md",
  "openspec/specs/repository-checks/spec.md",
  "tools/docs/docs-diagrams.ts",
  "packages/report/package.json",
  "packages/report/tsconfig.json",
  "packages/report/vitest.config.ts",
  "apps/cli/vitest.config.ts",
  "examples/demo-repo/README.md",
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
  const paths = Array.from({ length: 12 }, (_, index) => `docs/file-${String(index)}.md`);
  const reason = fullReason(changedInput(paths));
  expect(reason).toContain("docs/file-9.md");
  expect(reason).not.toContain("docs/file-10.md");
});

const lintParts = ["lint:eslint", "lint:guard", "spell", "ls-lint", "structure:size"];

test("the hook runs the full set without the long checks, in three phases", () => {
  const steps = pushCheckSteps(FULL_CHECK_STEPS);
  const expected = FULL_CHECK_STEPS.map((step) => step.id)
    .flatMap((id) => (id === "lint" ? lintParts : [id]))
    .filter((id) => id !== "mutation" && id !== "lint:eslint");
  expect(steps.map((step) => step.id).toSorted()).toEqual(expected.toSorted());
  expect(steps.filter((step) => step.phase === 1).map((step) => step.id)).toContain("ls-lint");
  expect(steps.filter((step) => step.phase === 2).map((step) => step.id)).toEqual(["build"]);
  expect(steps.find((step) => step.phase === 3)?.id).toBe("test:ci");
});

test("the hook runs each step as check:full does, only in parallel", () => {
  const steps = pushCheckSteps(FULL_CHECK_STEPS);
  for (const full of FULL_CHECK_STEPS.filter((step) => !["lint", "mutation"].includes(step.id))) {
    const pushed = steps.find((step) => step.id === full.id);
    expect(pushed).toMatchObject({ command: full.command, args: full.args });
    expect(pushed?.env).toEqual(full.env);
  }
});

test("the split lint steps are exactly the parts of the lint script", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8")) as {
    scripts: Record<string, string>;
  };
  const parts = pushCheckSteps(FULL_CHECK_STEPS)
    .filter((step) => lintParts.includes(step.id))
    .map((step) => `pnpm ${step.id}`);
  // The type-aware lint is the one part that only `check:full` runs.
  expect(manifest.scripts.lint?.split(" && ").toSorted()).toEqual(
    [...parts, "pnpm lint:eslint"].toSorted(),
  );
});

test("full steps retain every previous check in sequential phases", () => {
  expect(FULL_CHECK_STEPS.map((step) => step.id)).toEqual([
    "docs:diagrams-preflight",
    "secrets:full",
    "commitlint:commits",
    "audit:dependencies",
    "standards:verify",
    "format:check",
    "lint",
    "typecheck",
    "layers",
    "copies",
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
  expect(FULL_CHECK_STEPS.map((step) => step.phase)).toEqual(
    FULL_CHECK_STEPS.map((_, index) => index + 1),
  );
});

test("the full test step keeps Gitleaks and optional private-list requirements", () => {
  expect(FULL_CHECK_STEPS.find((step) => step.id === "test:ci")?.env).toEqual({
    CODESCAN_REQUIRE_GITLEAKS: "1",
  });
  expect(fullCheckSteps(true).find((step) => step.id === "test:ci")?.env).toEqual({
    CODESCAN_REQUIRE_GITLEAKS: "1",
    CODESCAN_REQUIRE_PRIVATE_IDENTIFIERS: "1",
  });
  expect(fullCheckSteps(false)).toBe(FULL_CHECK_STEPS);
});

test("the full test step forwards an explicit private-list path", () => {
  const path = "/lists/private names.json";
  expect(fullCheckSteps(false, true, path).find((step) => step.id === "test:ci")?.env).toEqual({
    CODESCAN_REQUIRE_GITLEAKS: "1",
    CODESCAN_PRIVATE_IDENTIFIERS: path,
  });
  expect(fullCheckSteps(true, true, path).find((step) => step.id === "test:ci")?.env).toEqual({
    CODESCAN_REQUIRE_GITLEAKS: "1",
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

test("package scripts share the runner and lefthook routes pushes through it", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  ) as { readonly scripts: Readonly<Record<string, string>> };
  expect(manifest.scripts["check:push"]).toBe("node tools/checks/check-push.ts");
  expect(manifest.scripts["check:full"]).toBe("node tools/checks/check-push.ts --full");
  const hook = readFileSync(new URL("../../lefthook.yml", import.meta.url), "utf8");
  expect(hook).toContain('pnpm check:push --push-refs "$push_refs"');
  expect(hook).not.toContain("name: typecheck");
  expect(hook).toContain("use_stdin: true");
  expect(hook).toContain("run: gitleaks git --pre-commit --staged --no-banner --redact");
  expect(hook).toContain('files: "echo lefthook.yml"');
});
