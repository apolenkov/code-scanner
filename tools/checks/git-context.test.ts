import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, test, vi } from "vitest";

import { runPushChecks } from "./check-push.ts";
import {
  findRoot,
  readChangedFiles,
  readFileReadingTests,
  resolveCommit,
  runGit,
} from "./git-context.ts";
import type { RunSummary } from "./runner.ts";
import type { CheckStep } from "./steps.ts";
import { listPackages } from "./workspace.ts";

const GIT_BIN = "/usr/bin/git";
const ZERO = "0".repeat(40);
const OTHER = "b".repeat(40);

const git = (root: string, args: readonly string[]): void => {
  const result = spawnSync(GIT_BIN, ["-C", root, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
};

const writeFile = (root: string, path: string, content: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};

const REPO_FILES: readonly (readonly [string, string])[] = [
  [
    "packages/core/package.json",
    JSON.stringify({ name: "@codescan/core", scripts: { test: "vitest run" } }),
  ],
  ["packages/core/src/index.ts", "export const core = 1;\n"],
  [
    "packages/report/package.json",
    JSON.stringify({
      name: "@codescan/report",
      scripts: { test: "vitest run" },
      dependencies: { "@codescan/core": "workspace:*" },
    }),
  ],
  ["packages/report/src/index.ts", "export const report = 1;\n"],
  ["packages/report/src/io.fixture.ts", 'import { readFile } from "node:fs/promises";\n'],
  ["packages/report/src/io.fixtures.ts", 'import { readFile } from "node:fs/promises";\n'],
  ["packages/report/src/read.ts", 'import { readFileSync } from "node:fs";\n'],
  ["packages/report/src/reader.test.ts", 'import { readFileSync } from "node:fs";\n'],
  [
    "packages/report/src/test-utils/helper.ts",
    'import { readFileSync } from "node:fs/promises";\n',
  ],
  ["packages/report/src/plain.test.ts", "export const plain = true;\n"],
  [
    "apps/cli/package.json",
    JSON.stringify({
      name: "@codescan/cli",
      scripts: { test: "vitest run" },
      dependencies: { "@codescan/report": "workspace:*" },
    }),
  ],
  ["apps/cli/src/index.ts", "export const cli = 1;\n"],
];

const createRepo = (): { readonly root: string; readonly base: string } => {
  const root = mkdtempSync(join(tmpdir(), "push-checks-git-"));
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.email", "fixture@example.invalid"]);
  git(root, ["config", "user.name", "fixture"]);
  for (const [path, content] of REPO_FILES) writeFile(root, path, content);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "chore: base"]);
  const base = runGit(root, ["rev-parse", "HEAD"]).stdout;
  git(root, ["update-ref", "refs/remotes/origin/main", base]);
  return { root, base };
};

const commitFile = (root: string, path: string, content: string): string => {
  writeFile(root, path, content);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "feat(report): test change"]);
  return runGit(root, ["rev-parse", "HEAD"]).stdout;
};

const emptySummary = (steps: readonly CheckStep[]): RunSummary => ({
  passed: steps.map((step) => step.id),
  failed: [],
  skipped: [],
});

interface Captured {
  readonly deps: {
    readonly run: (steps: readonly CheckStep[]) => Promise<RunSummary>;
  };
  readonly captured: CheckStep[][];
}

const captureRun = (): Captured => {
  const captured: CheckStep[][] = [];
  return {
    captured,
    deps: {
      run: (steps) => {
        captured.push([...steps]);
        return Promise.resolve(emptySummary(steps));
      },
    },
  };
};

const withRepo = (
  run: (fixture: { readonly root: string; readonly base: string }) => void,
): void => {
  const fixture = createRepo();
  try {
    run(fixture);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
};

describe("real Git rename selection", { timeout: 30_000 }, () => {
  test("a rename selects both paths through NUL parsing", () => {
    withRepo(({ root }) => {
      git(root, ["checkout", "-q", "-b", "rename"]);
      renameSync(join(root, "packages/report/src/read.ts"), join(root, "apps/cli/src/read.ts"));
      git(root, ["add", "-A"]);
      git(root, ["commit", "-q", "-m", "refactor(report): move reader"]);
      const changed = readChangedFiles(root, "origin/main");
      expect(changed.ok).toBe(true);
      expect([...changed.files].sort()).toEqual([
        "apps/cli/src/read.ts",
        "packages/report/src/read.ts",
      ]);
    });
  });
});

describe("real Git spaced paths", { timeout: 30_000 }, () => {
  test("NUL parsing keeps paths with trailing spaces", () => {
    withRepo(({ root }) => {
      git(root, ["checkout", "-q", "-b", "space-path"]);
      commitFile(root, "packages/report/src/trailing-space.ts ", "export const spaced = true;\n");
      expect(readChangedFiles(root, "origin/main").files).toEqual([
        "packages/report/src/trailing-space.ts ",
      ]);
    });
  });
});

describe("real Git file readers", { timeout: 30_000 }, () => {
  test("file-reading tests are found and production modules are ignored", () => {
    withRepo(({ root }) => {
      expect(readFileReadingTests(root, "packages/report").toSorted()).toEqual([
        "src/io.fixture.ts",
        "src/io.fixtures.ts",
        "src/reader.test.ts",
        "src/test-utils/helper.ts",
      ]);
      expect(readFileReadingTests(root, "packages/core")).toEqual([]);
      expect(() => readFileReadingTests(join(root, "missing"), "packages/report")).toThrow();
    });
  });
});

describe("real Git workspace packages", { timeout: 30_000 }, () => {
  test("workspace packages expose dependencies and test scripts", () => {
    withRepo(({ root }) => {
      const packages = listPackages(root);
      expect(
        packages.map((pkg) => [pkg.name, pkg.dir, pkg.dependencies, pkg.hasTestScript]),
      ).toEqual([
        ["@codescan/cli", "apps/cli", ["@codescan/report"], true],
        ["@codescan/core", "packages/core", [], true],
        ["@codescan/report", "packages/report", ["@codescan/core"], true],
      ]);
      expect(packages.find((pkg) => pkg.dir === "packages/report")?.fileReadingTests).toEqual([
        "src/io.fixture.ts",
        "src/io.fixtures.ts",
        "src/reader.test.ts",
        "src/test-utils/helper.ts",
      ]);
    });
  });
});

describe("broken workspace manifests", { timeout: 30_000 }, () => {
  test("broken manifests and missing workspaces fail selection", () => {
    const root = mkdtempSync(join(tmpdir(), "push-checks-workspace-"));
    try {
      writeFile(root, "apps/bad/package.json", "{}");
      expect(() => listPackages(root)).toThrow(/no package name/u);
      const empty = mkdtempSync(join(tmpdir(), "push-checks-empty-"));
      try {
        expect(listPackages(empty)).toEqual([]);
      } finally {
        rmSync(empty, { recursive: true, force: true });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("real Git tags and root discovery", { timeout: 30_000 }, () => {
  test("real HEAD, annotated tag dereference and findRoot", () => {
    withRepo(({ root, base }) => {
      const previous = process.cwd();
      try {
        git(root, ["tag", "-a", "-m", "annotated", "v1", base]);
        const tagSha = runGit(root, ["rev-parse", "refs/tags/v1"]).stdout;
        expect(tagSha).not.toBe(base);
        expect(resolveCommit(root, tagSha)).toBe(base);
        expect(resolveCommit(root, "missing")).toBeUndefined();
        process.chdir(root);
        expect(findRoot()).toBe(realpathSync(root));
      } finally {
        process.chdir(previous);
      }
    });
  });
});

describe("check:push mismatched refs", { timeout: 30_000 }, () => {
  test("mismatched pushed commit rejects before running checks", async () => {
    const { root, base } = createRepo();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      let ran = false;
      const code = await runPushChecks(
        root,
        ["--push-refs", `refs/heads/topic ${OTHER} refs/heads/topic ${ZERO}`],
        {
          run: () => {
            ran = true;
            return Promise.resolve({ passed: [], failed: [], skipped: [] });
          },
        },
      );
      expect(code).toBe(1);
      expect(ran).toBe(false);
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining(`checked tree is ${base}, pushed commit is ${OTHER}`),
      );
    } finally {
      error.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check:push malformed and deletion refs", { timeout: 30_000 }, () => {
  test("malformed refs reject and deletion-only pushes skip checks", async () => {
    const { root, base } = createRepo();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      let ran = false;
      const deps = {
        run: () => {
          ran = true;
          return Promise.resolve({ passed: [], failed: [], skipped: [] });
        },
      };
      expect(await runPushChecks(root, ["--push-refs", "broken"], deps)).toBe(1);
      const deletion = `refs/heads/old ${ZERO} refs/heads/old ${base}`;
      expect(await runPushChecks(root, ["--push-refs", deletion], deps)).toBe(0);
      expect(ran).toBe(false);
      expect(log).toHaveBeenCalledWith(
        "check:push: push contains only branch deletions; no checks required",
      );
    } finally {
      error.mockRestore();
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

const FAST_STEP_IDS = [
  "secrets:commits",
  "commitlint:commits",
  "test:repository",
  "typecheck:changed",
  "typecheck:tools",
  "layers",
  "test:changed:@codescan/report",
  "test:files:@codescan/report",
  "test:dependents:@codescan/cli",
];

const topicFixture = (): { readonly root: string; readonly refs: string } => {
  const { root } = createRepo();
  git(root, ["checkout", "-q", "-b", "topic"]);
  const head = commitFile(root, "packages/report/src/index.ts", "export const report = 2;\n");
  return { root, refs: `refs/heads/topic ${head} refs/heads/topic ${ZERO}` };
};

describe("check:push fast branch plan", { timeout: 30_000 }, () => {
  test("a matching branch push runs the fast plan", async () => {
    const { root, refs } = topicFixture();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const run = captureRun();
      expect(await runPushChecks(root, ["--push-refs", refs], run.deps)).toBe(0);
      const ids = run.captured[0]?.map((step) => step.id);
      // The edited file is TypeScript, so the two linter steps join the plan after the types.
      expect(ids).toEqual([
        ...FAST_STEP_IDS.slice(0, 6),
        "lint:changed",
        "lint-guard:changed",
        ...FAST_STEP_IDS.slice(6),
      ]);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("fast branch checks"));
    } finally {
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

const topicCommitFixture = (
  path: string,
  content: string,
): { readonly root: string; readonly refs: string } => {
  const { root } = createRepo();
  git(root, ["checkout", "-q", "-b", "topic"]);
  const head = commitFile(root, path, content);
  return { root, refs: `refs/heads/topic ${head} refs/heads/topic ${ZERO}` };
};

const COMMIT_CHECK_IDS = ["secrets:commits", "commitlint:commits"];
const DOC_CHECK_IDS = [
  "docs:diagrams-preflight",
  "spec:check",
  "repo:lint",
  "docs:links",
  "test:documents",
];

describe("check:push documents branch plan", { timeout: 30_000 }, () => {
  test.each(["docs/guide.md", "docs/images/map.svg", "README.md"])(
    "a commit changing %s runs the commit and document checks without any package tests",
    async (path) => {
      const { root, refs } = topicCommitFixture(path, "changed\n");
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      try {
        const run = captureRun();
        expect(await runPushChecks(root, ["--push-refs", refs], run.deps)).toBe(0);
        expect(run.captured[0]?.map((step) => step.id)).toEqual([
          ...COMMIT_CHECK_IDS,
          ...DOC_CHECK_IDS,
          "test:repository",
        ]);
        expect(log).toHaveBeenCalledWith(expect.stringContaining("fast branch checks"));
      } finally {
        log.mockRestore();
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});

describe("check:push settings branch plan", { timeout: 30_000 }, () => {
  test.each(["pnpm-lock.yaml", "lefthook.yml"])(
    "a commit changing %s runs the push set and prints the refused path",
    async (path) => {
      const { root, refs } = topicCommitFixture(path, "changed\n");
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      try {
        const run = captureRun();
        expect(await runPushChecks(root, ["--push-refs", refs], run.deps)).toBe(0);
        expect(run.captured[0]?.map((step) => step.id)).toContain("test:ci");
        expect(log).toHaveBeenCalledWith(
          expect.stringContaining(`changed paths outside package src: ${path}`),
        );
      } finally {
        log.mockRestore();
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});

describe("check:push test data branch plan", { timeout: 30_000 }, () => {
  test("a snapshot document inside package src selects its package tests and the document checks", async () => {
    const { root, refs } = topicCommitFixture(
      "packages/report/src/__snapshots__/report.md",
      "# snapshot\n",
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const run = captureRun();
      expect(await runPushChecks(root, ["--push-refs", refs], run.deps)).toBe(0);
      const ids = run.captured[0]?.map((step) => step.id) ?? [];
      expect(ids).toEqual(
        expect.arrayContaining([...FAST_STEP_IDS, "docs:links", "test:documents"]),
      );
      expect(log).toHaveBeenCalledWith(expect.stringContaining("fast branch checks"));
    } finally {
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check:push fast branch failures", { timeout: 30_000 }, () => {
  test("a failed fast step sets exit code 1", async () => {
    const { root, refs } = topicFixture();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const fail = await runPushChecks(root, ["--push-refs", refs], {
        run: (steps) => Promise.resolve({ passed: [], failed: [steps[0]?.id ?? ""], skipped: [] }),
      });
      expect(fail).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("failed steps:"));
    } finally {
      error.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check:push full set", { timeout: 30_000 }, () => {
  test("push to main runs the push set and --full runs everything", async () => {
    const { root } = createRepo();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      git(root, ["checkout", "-q", "-b", "topic"]);
      const head = commitFile(root, "packages/report/src/index.ts", "export const report = 3;\n");
      const run = captureRun();
      const refs = `refs/heads/topic ${head} refs/heads/main ${ZERO}`;
      expect(await runPushChecks(root, ["--push-refs", refs], run.deps)).toBe(0);
      const hook = run.captured[0]?.map((step) => step.id);
      expect(hook).toEqual(
        expect.arrayContaining(["test:ci", "docs:lychee-online", "e2e:scale-smoke"]),
      );
      expect(hook).not.toContain("mutation");
      expect(await runPushChecks(root, ["--full"], run.deps)).toBe(0);
      expect(run.captured[1]?.map((step) => step.id)).toEqual(
        expect.arrayContaining(["test:ci", "mutation", "e2e:scale-smoke"]),
      );
      expect(log).toHaveBeenCalledWith(expect.stringContaining("the push set of checks"));
      expect(log).toHaveBeenCalledWith(expect.stringContaining("running full checks"));
    } finally {
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check:push missing origin/main", { timeout: 30_000 }, () => {
  test("a missing origin/main falls back to full", async () => {
    const { root } = createRepo();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      git(root, ["checkout", "-q", "-b", "topic"]);
      commitFile(root, "packages/report/src/index.ts", "export const report = 4;\n");
      git(root, ["update-ref", "-d", "refs/remotes/origin/main"]);
      const run = captureRun();
      expect(await runPushChecks(root, [], run.deps)).toBe(0);
      expect(run.captured[0]?.map((step) => step.id)).toContain("test:ci");
      expect(log).toHaveBeenCalledWith(expect.stringContaining("origin/main is not available"));
    } finally {
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check:push selection failure", { timeout: 30_000 }, () => {
  test("failed package selection falls back to full", async () => {
    const { root } = createRepo();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      git(root, ["checkout", "-q", "-b", "topic"]);
      commitFile(root, "packages/report/src/index.ts", "export const report = 5;\n");
      writeFile(root, "packages/report/package.json", "{}");
      const run = captureRun();
      expect(await runPushChecks(root, [], run.deps)).toBe(0);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("fast selection failed"));
    } finally {
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check:push from main", { timeout: 30_000 }, () => {
  test("a manual check on main runs the hook set", async () => {
    const { root } = createRepo();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const run = captureRun();
      expect(await runPushChecks(root, [], run.deps)).toBe(0);
      expect(run.captured[0]?.map((step) => step.id)).toContain("test:ci");
      expect(log).toHaveBeenCalledWith(expect.stringContaining("push targets main"));
    } finally {
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check:push git comparison failure", { timeout: 30_000 }, () => {
  test("an unrelated history falls back to full with the git error", async () => {
    const orphan = mkdtempSync(join(tmpdir(), "push-checks-orphan-"));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      git(orphan, ["init", "-q", "-b", "main"]);
      git(orphan, ["config", "user.email", "fixture@example.invalid"]);
      git(orphan, ["config", "user.name", "fixture"]);
      writeFile(orphan, "file.txt", "one\n");
      git(orphan, ["add", "-A"]);
      git(orphan, ["commit", "-q", "-m", "chore: one"]);
      git(orphan, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
      git(orphan, ["checkout", "-q", "--orphan", "topic"]);
      git(orphan, ["commit", "-q", "--allow-empty", "-m", "chore: two"]);
      const run = captureRun();
      expect(await runPushChecks(orphan, [], run.deps)).toBe(0);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("git comparison failed"));
    } finally {
      log.mockRestore();
      rmSync(orphan, { recursive: true, force: true });
    }
  });
});
