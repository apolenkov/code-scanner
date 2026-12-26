import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, test, vi } from "vitest";

import { PRIVATE_IDENTIFIERS_ENV } from "../../repository/private-identifiers/private-identifiers.ts";
import { runPushChecks } from "../check-push.ts";
import { readWorktreeStatus, runGit } from "../git-context.ts";
import type { CheckStep } from "../steps.ts";
import { createGitRepo, git, writeFile } from "./git-repo.fixture.ts";

const ZERO = "0".repeat(40);
const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const COMMITLINT_CLI = join(REPO_ROOT, "node_modules", "@commitlint", "cli", "cli.js");
const SCORE_PATH = "packages/report/src/score.test.ts";
const FAILING_SCORE = [
  'import { expect, test } from "vitest";',
  "",
  'test("score", () => {',
  '  expect(Number.parseInt("4", 10)).toBe(5);',
  "});",
  "",
].join("\n");
const FIXED_SCORE = FAILING_SCORE.replace("toBe(5)", "toBe(4)");

const REPO_FILES: readonly (readonly [string, string])[] = [
  [
    "packages/report/package.json",
    JSON.stringify({ name: "@codescan/report", scripts: { test: "vitest run" } }),
  ],
  ["packages/report/src/index.ts", "export const report = 1;\n"],
];

const createRepo = (): { readonly root: string; readonly base: string } =>
  createGitRepo("push-checks-worktree-", REPO_FILES);

const commitOnTopic = (
  root: string,
  change: {
    readonly path: string;
    readonly content: string;
    readonly message: string;
  },
): string => {
  git(root, ["checkout", "-q", "-b", "topic"]);
  writeFile(root, change.path, change.content);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", change.message]);
  return runGit(root, ["rev-parse", "HEAD"]).stdout;
};

const topicFixture = (): {
  readonly root: string;
  readonly head: string;
  readonly refs: string;
} => {
  const { root } = createRepo();
  const head = commitOnTopic(root, {
    path: "packages/report/src/index.ts",
    content: "export const report = 2;\n",
    message: "feat(report): change",
  });
  return { root, head, refs: `refs/heads/topic ${head} refs/heads/topic ${ZERO}` };
};

const failingScoreRepo = (): {
  readonly root: string;
  readonly head: string;
  readonly refs: string;
} => {
  const { root } = createRepo();
  const head = commitOnTopic(root, {
    path: SCORE_PATH,
    content: FAILING_SCORE,
    message: "test(report): check score",
  });
  return { root, head, refs: `refs/heads/topic ${head} refs/heads/topic ${ZERO}` };
};

/** Observe whether the runner was reached without executing a check step. */
const runSelectionProbe = async (
  root: string,
  refs: string,
): Promise<{ readonly code: number; readonly ran: boolean }> => {
  const run = vi.fn(() => Promise.resolve({ passed: [], failed: [], skipped: [] }));
  const code = await runPushChecks(root, ["--push-refs", refs], { run });
  return { code, ran: run.mock.calls.length > 0 };
};

const cleanupErrorProbe = (root: string, error: { mockRestore: () => void }): void => {
  error.mockRestore();
  rmSync(root, { recursive: true, force: true });
};

const runScoreProbe = async (
  root: string,
  refs: string,
): Promise<{ readonly code: number; readonly ran: boolean }> => {
  let ran = false;
  const code = await runPushChecks(root, ["--push-refs", refs], {
    run: (steps) => {
      ran = true;
      const text = readFileSync(join(root, SCORE_PATH), "utf8");
      const failed = text.includes("toBe(5)") ? ["test:changed:@codescan/report"] : [];
      return Promise.resolve({
        passed: failed.length === 0 ? steps.map((step) => step.id) : [],
        failed,
        skipped: [],
      });
    },
  });
  return { code, ran };
};

const createNoOriginRepo = (): string => {
  const root = mkdtempSync(join(tmpdir(), "push-checks-no-origin-"));
  try {
    git(root, ["init", "-q", "-b", "main"]);
    git(root, ["config", "user.email", "fixture@example.invalid"]);
    git(root, ["config", "user.name", "fixture"]);
    writeFile(root, ".gitignore", "node_modules\n");
    writeFile(root, "package.json", JSON.stringify({ name: "fixture", type: "module" }));
    writeFile(
      root,
      "commitlint.config.ts",
      readFileSync(join(REPO_ROOT, "commitlint.config.ts"), "utf8"),
    );
    symlinkSync(join(REPO_ROOT, "node_modules"), join(root, "node_modules"), "dir");
    git(root, ["add", ".gitignore", "package.json", "commitlint.config.ts"]);
    git(root, ["commit", "-q", "-m", "test(report): valid subject"]);
    return root;
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
};

const runFullCommitlintProbe = async (
  root: string,
): Promise<{ readonly code: number; readonly args: readonly string[] | undefined }> => {
  const captured: CheckStep[][] = [];
  const code = await runPushChecks(root, ["--full"], {
    run: (steps) => {
      captured.push([...steps]);
      const commitlint = steps.find((step) => step.id === "commitlint:commits");
      const result = spawnSync(
        process.execPath,
        [COMMITLINT_CLI, ...(commitlint?.args.slice(2) ?? [])],
        { cwd: root, encoding: "utf8" },
      );
      return Promise.resolve({
        passed: result.status === 0 ? steps.map((step) => step.id) : [],
        failed: result.status === 0 ? [] : ["commitlint:commits"],
        skipped: [],
      });
    },
  });
  return { code, args: captured[0]?.find((step) => step.id === "commitlint:commits")?.args };
};

describe("worktree status", { timeout: 30_000 }, () => {
  test("reports clean and unstaged tracked changes", () => {
    const { root } = createRepo();
    try {
      expect(readWorktreeStatus(root)).toEqual({
        ok: true,
        staged: [],
        unstaged: [],
        untracked: [],
      });
      writeFile(root, "packages/report/src/index.ts", "export const report = 9;\n");
      expect(readWorktreeStatus(root)).toEqual({
        ok: true,
        staged: [],
        unstaged: ["packages/report/src/index.ts"],
        untracked: [],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("worktree status staged changes", { timeout: 30_000 }, () => {
  test("reports staged tracked changes and untracked files", () => {
    const { root } = createRepo();
    try {
      writeFile(root, "packages/report/src/index.ts", "export const report = 9;\n");
      git(root, ["add", "packages/report/src/index.ts"]);
      writeFile(root, "packages/report/src/extra.ts", "export const extra = 1;\n");
      writeFile(root, "packages/report/notes.txt", "notes\n");
      writeFile(root, "packages/report/src/data.json", "{}\n");
      const state = readWorktreeStatus(root);
      expect(state.ok).toBe(true);
      if (!state.ok) return;
      expect(state.staged).toEqual(["packages/report/src/index.ts"]);
      expect(state.unstaged).toEqual([]);
      expect(state.untracked).toEqual([
        "packages/report/notes.txt",
        "packages/report/src/data.json",
        "packages/report/src/extra.ts",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("worktree status errors", { timeout: 30_000 }, () => {
  test("reports a Git read error", () => {
    const root = mkdtempSync(join(tmpdir(), "push-checks-not-git-"));
    try {
      const state = readWorktreeStatus(root);
      expect(state.ok).toBe(false);
      if (state.ok) return;
      expect(state.error.length).toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check:push dirty worktree", { timeout: 30_000 }, () => {
  test("an unstaged test fix is rejected while the committed test fails", async () => {
    const { root, refs } = failingScoreRepo();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await runScoreProbe(root, refs)).toEqual({ code: 1, ran: true });
      writeFile(root, SCORE_PATH, FIXED_SCORE);
      expect(await runScoreProbe(root, refs)).toEqual({ code: 1, ran: false });
      expect(error).toHaveBeenCalledWith(expect.stringContaining(`unstaged: ${SCORE_PATH}`));
      expect(error).toHaveBeenCalledWith(expect.stringContaining("commit or stash"));
    } finally {
      cleanupErrorProbe(root, error);
    }
  });
});

describe("check:push edits during the checks", { timeout: 30_000 }, () => {
  test("a file changed while the checks run stops the push", async () => {
    const { root, refs } = topicFixture();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const run = (steps: readonly CheckStep[], edit: boolean) => {
      if (edit) writeFile(root, "packages/report/src/index.ts", "export const report = 3;\n");
      return Promise.resolve({ passed: steps.map((step) => step.id), failed: [], skipped: [] });
    };
    try {
      const args = ["--push-refs", refs];
      expect(await runPushChecks(root, args, { run: (steps) => run(steps, false) })).toBe(0);
      expect(await runPushChecks(root, args, { run: (steps) => run(steps, true) })).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("unstaged: packages/report/src"));
    } finally {
      cleanupErrorProbe(root, error);
    }
  });
});

describe("check:push branch switch during the checks", { timeout: 30_000 }, () => {
  test("a clean switch to another commit stops the push", async () => {
    const { root, refs } = topicFixture();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const code = await runPushChecks(root, ["--push-refs", refs], {
        run: (steps) => {
          git(root, ["checkout", "-q", "main"]);
          return Promise.resolve({ passed: steps.map((step) => step.id), failed: [], skipped: [] });
        },
      });
      expect(code).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("HEAD changed"));
    } finally {
      cleanupErrorProbe(root, error);
    }
  });
});

describe("check:push staged worktree", { timeout: 30_000 }, () => {
  test("a staged test fix is rejected while the committed test fails", async () => {
    const { root, refs } = failingScoreRepo();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      writeFile(root, SCORE_PATH, FIXED_SCORE);
      git(root, ["add", SCORE_PATH]);
      expect(await runScoreProbe(root, refs)).toEqual({ code: 1, ran: false });
      expect(error).toHaveBeenCalledWith(expect.stringContaining(`staged: ${SCORE_PATH}`));
      expect(error).toHaveBeenCalledWith(expect.stringContaining("commit or stash"));
    } finally {
      cleanupErrorProbe(root, error);
    }
  });
});

describe("check:push untracked package source", { timeout: 30_000 }, () => {
  test("an untracked source file is rejected before selection", async () => {
    const { root, refs } = topicFixture();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      writeFile(root, "packages/report/src/extra.ts", "export const extra = 1;\n");
      expect(await runSelectionProbe(root, refs)).toEqual({ code: 1, ran: false });
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining("untracked files: packages/report/src/extra.ts"),
      );
      expect(error).toHaveBeenCalledWith(expect.stringContaining("commit or remove"));
    } finally {
      cleanupErrorProbe(root, error);
    }
  });
});

describe("check:push untracked repository input", { timeout: 30_000 }, () => {
  test("an untracked root configuration stops checks before selection", async () => {
    const { root, refs } = topicFixture();
    try {
      writeFile(root, "local-check-config.json", "{}\n");
      expect(await runSelectionProbe(root, refs)).toEqual({ code: 1, ran: false });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check:push full push dirty worktree", { timeout: 30_000 }, () => {
  test("a full push is rejected when tracked files differ from HEAD", async () => {
    const { root, head } = topicFixture();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      writeFile(root, "packages/report/src/index.ts", "export const report = 99;\n");
      const refs = `refs/heads/topic ${head} refs/heads/main ${ZERO}`;
      expect(await runSelectionProbe(root, refs)).toEqual({ code: 1, ran: false });
      expect(error).toHaveBeenCalledWith(expect.stringContaining("commit or stash"));
    } finally {
      cleanupErrorProbe(root, error);
    }
  });
});

describe("check:push hidden tracked changes", { timeout: 30_000 }, () => {
  test.each(["--assume-unchanged", "--skip-worktree"])(
    "rejects a tracked file hidden by %s",
    async (flag) => {
      const { root, refs } = failingScoreRepo();
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        git(root, ["update-index", flag, SCORE_PATH]);
        writeFile(root, SCORE_PATH, FIXED_SCORE);
        expect(await runScoreProbe(root, refs)).toEqual({ code: 1, ran: false });
        expect(error).toHaveBeenCalledWith(expect.stringContaining("index flags"));
        expect(error).toHaveBeenCalledWith(expect.stringContaining(SCORE_PATH));
        expect(error).not.toHaveBeenCalledWith(expect.stringContaining("fix Git access"));
      } finally {
        cleanupErrorProbe(root, error);
      }
    },
  );
});

describe("check:full dirty tree without push refs", { timeout: 30_000 }, () => {
  test("rejects a fix that exists only in the working tree", async () => {
    const { root } = failingScoreRepo();
    const run = vi.fn(() => Promise.resolve({ passed: [], failed: [], skipped: [] }));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      writeFile(root, SCORE_PATH, FIXED_SCORE);
      expect(await runPushChecks(root, ["--full"], { run })).toBe(1);
      expect(run).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith(expect.stringContaining(`unstaged: ${SCORE_PATH}`));
    } finally {
      cleanupErrorProbe(root, error);
    }
  });
});

describe("check:push deletion with dirty worktree", { timeout: 30_000 }, () => {
  test("empty hook input and deletions skip checks even with local changes", async () => {
    const { root, base } = createRepo();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      writeFile(root, "packages/report/src/index.ts", "export const report = 99;\n");
      writeFile(root, "extra.txt", "local");
      const run = vi.fn(() => Promise.resolve({ passed: [], failed: [], skipped: [] }));
      expect(await runPushChecks(root, [], { run })).toBe(1);
      expect(await runPushChecks(root, ["--full", "--push-refs", ""], { run })).toBe(1);
      expect(run).not.toHaveBeenCalled();
      expect(await runSelectionProbe(root, "")).toEqual({ code: 0, ran: false });
      const deletion = `refs/heads/old ${ZERO} refs/heads/old ${base}`;
      expect(await runSelectionProbe(root, deletion)).toEqual({ code: 0, ran: false });
    } finally {
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check:full without origin/main", { timeout: 30_000 }, () => {
  test("runs the last-commit commitlint step successfully on a clean repo", async () => {
    const root = createNoOriginRepo();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(await runFullCommitlintProbe(root)).toEqual({
        code: 0,
        args: ["exec", "commitlint", "--last"],
      });
    } finally {
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check:full private identifiers path", { timeout: 30_000 }, () => {
  test("forwards the configured path to the test step", async () => {
    const root = createNoOriginRepo();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const previous = process.env[PRIVATE_IDENTIFIERS_ENV];
    const path = "/lists/private names.json";
    process.env[PRIVATE_IDENTIFIERS_ENV] = path;
    try {
      let stepEnv: Readonly<Record<string, string>> | undefined;
      const code = await runPushChecks(root, ["--full"], {
        run: (steps) => {
          stepEnv = steps.find((step) => step.id === "test:ci")?.env;
          return Promise.resolve({
            passed: steps.map((step) => step.id),
            failed: [],
            skipped: [],
          });
        },
      });
      expect(code).toBe(0);
      expect(stepEnv?.[PRIVATE_IDENTIFIERS_ENV]).toBe(path);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(process.env, PRIVATE_IDENTIFIERS_ENV);
      else process.env[PRIVATE_IDENTIFIERS_ENV] = previous;
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

const runFullCapturingTestEnv = async (root: string) => {
  let env: Readonly<Record<string, string>> | undefined;
  await runPushChecks(root, ["--full"], {
    run: (steps) => {
      env = steps.find((step) => step.id === "test:ci")?.env;
      return Promise.resolve({ passed: [], failed: [], skipped: [] });
    },
  });
  return env;
};

const testStepEnv = async (withDirectory: boolean) => {
  const root = createNoOriginRepo();
  const home = mkdtempSync(join(tmpdir(), "codescan-home-"));
  if (withDirectory) mkdirSync(join(home, ".config", "code-scanner"), { recursive: true });
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.stubEnv("HOME", home);
  vi.stubEnv(PRIVATE_IDENTIFIERS_ENV, "");
  try {
    return { env: await runFullCapturingTestEnv(root), home };
  } finally {
    vi.unstubAllEnvs();
    log.mockRestore();
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
};

describe("check:full default private identifiers path", { timeout: 30_000 }, () => {
  // The test step runs under a throwaway HOME, so it cannot find the list by itself.
  test("forwards the default list path when the list directory exists", async () => {
    const { env, home } = await testStepEnv(true);
    expect(env?.[PRIVATE_IDENTIFIERS_ENV]).toBe(
      join(home, ".config", "code-scanner", "private-identifiers.json"),
    );
  });

  test("forwards no path when the list directory is absent", async () => {
    const { env } = await testStepEnv(false);
    expect(env ?? {}).not.toHaveProperty(PRIVATE_IDENTIFIERS_ENV);
  });
});
