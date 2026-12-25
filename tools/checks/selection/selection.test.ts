import { expect, test } from "vitest";

import { affectedPackagesFor, directPackagesFor, selectPushPlan } from "../selection.ts";
import {
  baseInput,
  changedInput,
  fastPlan,
  fullReason,
  idsOf,
  packages,
  REPOSITORY_ID,
  stepOf,
} from "./selection-test-support.ts";

test("a leaf package change runs the commit checks, the repository gates and the related tests", () => {
  const changedFiles = ["packages/report/src/json/report-writer.ts"];
  const plan = fastPlan(selectPushPlan(changedInput(changedFiles)));
  expect(idsOf(plan)).toEqual([
    "secrets:commits",
    "commitlint:commits",
    REPOSITORY_ID,
    "typecheck:changed",
    "typecheck:tools",
    "layers",
    "lint:changed",
    "lint-guard:changed",
    "test:changed:@codescan/report",
    "test:dependents:@codescan/cli",
  ]);
  expect(plan.directPackages).toEqual(["@codescan/report"]);
  expect(plan.dependentPackages).toEqual(["@codescan/cli"]);
});

test("a fast push typechecks the touched packages and lints only the changed files", () => {
  const plan = fastPlan(
    selectPushPlan(changedInput(["packages/report/src/json/report-writer.ts"])),
  );
  expect(stepOf(plan, "typecheck:changed")).toEqual({
    id: "typecheck:changed",
    command: "pnpm",
    args: ["typecheck:changed"],
    phase: 3,
  });
  expect(stepOf(plan, "lint:changed")).toEqual({
    id: "lint:changed",
    command: "pnpm",
    args: ["lint:staged", "packages/report/src/json/report-writer.ts"],
    phase: 3,
  });
  expect(stepOf(plan, "lint-guard:changed")).toEqual({
    id: "lint-guard:changed",
    command: "pnpm",
    args: ["lint:guard:staged", "packages/report/src/json/report-writer.ts"],
    phase: 3,
  });
});

// `tools` imports the package sources and the layer rules span the tree, so a
// touched package runs both whole-tree steps in the fast plan too.
test("a fast push with a touched package also checks the tools types and the layers", () => {
  const plan = fastPlan(selectPushPlan(changedInput(["packages/core/src/index.ts"])));
  expect(stepOf(plan, "typecheck:tools")).toEqual({
    id: "typecheck:tools",
    command: "pnpm",
    args: ["typecheck:tools"],
    phase: 3,
  });
  expect(stepOf(plan, "layers")).toEqual({
    id: "layers",
    command: "pnpm",
    args: ["layers"],
    phase: 3,
  });
});

test("a documents-only fast push runs neither the tools types nor the layers", () => {
  const plan = fastPlan(selectPushPlan(changedInput(["docs/guide.md"])));
  expect(stepOf(plan, "typecheck:tools")).toBeUndefined();
  expect(stepOf(plan, "layers")).toBeUndefined();
});

test("deleted and non-code changed files stay out of the linter steps", () => {
  const plan = fastPlan(
    selectPushPlan(
      baseInput({
        changedFiles: [
          "packages/core/src/gone.ts",
          "packages/core/src/kept.ts",
          "packages/core/src/data.json",
          "README.md",
        ],
        existingChangedFiles: [
          "packages/core/src/kept.ts",
          "packages/core/src/data.json",
          "README.md",
        ],
      }),
    ),
  );
  expect(stepOf(plan, "lint:changed")?.args).toEqual(["lint:staged", "packages/core/src/kept.ts"]);
  expect(stepOf(plan, "lint-guard:changed")?.args).toEqual([
    "lint:guard:staged",
    "packages/core/src/kept.ts",
  ]);
  // The package is still selected, so its types and tests run even without code files.
  expect(stepOf(plan, "typecheck:changed")).toBeDefined();
  expect(stepOf(plan, "test:changed:@codescan/core")).toBeDefined();
});

test("a change with no existing files at all runs no linter step", () => {
  const plan = fastPlan(
    selectPushPlan(
      baseInput({
        changedFiles: ["packages/core/src/gone.ts"],
        existingChangedFiles: [],
      }),
    ),
  );
  expect(stepOf(plan, "lint:changed")).toBeUndefined();
  expect(stepOf(plan, "lint-guard:changed")).toBeUndefined();
  expect(stepOf(plan, "typecheck:changed")).toBeDefined();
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
