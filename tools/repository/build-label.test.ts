import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { createGitRepo, git, writeFile } from "../checks/worktree/git-repo.fixture.ts";
import { buildLabel } from "./build-label.ts";

const withRepo = (run: (root: string, expected: string) => void): void => {
  vi.stubEnv("GIT_COMMITTER_DATE", "2026-12-27T14:34:56+02:00");
  const { root, base } = createGitRepo("build-label-", [["source.txt", "fixture\n"]]);
  try {
    run(root, `Build ${base.slice(0, 7)} · 2026-12-27 12:34 UTC`);
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
};

test("identifies a clean commit by its UTC timestamp, independent of build time", () => {
  withRepo((root, expected) => {
    expect(buildLabel(root)).toBe(expected);
    expect(buildLabel(root)).toBe(expected);
  });
});

test("marks both tracked changes and untracked source as dirty", () => {
  withRepo((root, expected) => {
    writeFile(root, "source.txt", "modified\n");
    expect(buildLabel(root)).toBe(`${expected} dirty`);
    git(root, ["restore", "source.txt"]);
    writeFile(root, "extra.txt", "untracked\n");
    expect(buildLabel(root)).toBe(`${expected} dirty`);
  });
});

test("does not label an exported source directory with its parent repository's SHA", () => {
  withRepo((root) => {
    writeFile(root, "nested/source.txt", "fixture\n");
    expect(buildLabel(join(root, "nested"))).toBe("Build unknown");
  });
});

test("uses an explicit unknown fallback without Git history", () => {
  const root = mkdtempSync(join(tmpdir(), "build-label-export-"));
  try {
    expect(buildLabel(root)).toBe("Build unknown");
    git(root, ["init", "-q"]);
    expect(buildLabel(root)).toBe("Build unknown");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("does not imply a clean build with Git flags hiding tracked changes", () => {
  withRepo((root, expected) => {
    git(root, ["update-index", "--assume-unchanged", "source.txt"]);
    writeFile(root, "source.txt", "hidden change\n");
    expect(buildLabel(root)).toBe(`${expected} dirty`);
  });
});

test("ignores foreign Git object and index environment overrides", () => {
  const other = createGitRepo("build-label-other-", [["other.txt", "elsewhere\n"]]);
  try {
    withRepo((root, expected) => {
      vi.stubEnv("GIT_DIR", join(other.root, ".git"));
      vi.stubEnv("GIT_INDEX_FILE", join(other.root, ".git/index"));
      vi.stubEnv("GIT_WORK_TREE", root);
      expect(buildLabel(root)).toBe(expected);
    });
  } finally {
    rmSync(other.root, { recursive: true, force: true });
  }
});
