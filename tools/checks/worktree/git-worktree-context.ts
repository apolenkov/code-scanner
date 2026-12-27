// Identify the ordinary worktree independently of Git's environment overrides.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { relative, sep } from "node:path";

const GIT_BIN = "/usr/bin/git";
const CONTEXT_VARIABLES = new Set([
  "GIT_DIR",
  "GIT_COMMON_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_COUNT",
]);
const CONTEXT_PATHS = [
  "rev-parse",
  "--path-format=absolute",
  "--show-toplevel",
  "--git-dir",
  "--git-common-dir",
  "--git-path",
  "index",
  "--git-path",
  "objects",
];
const CONTEXT_PATH_COUNT = 5;

const defaultEnvironment = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !CONTEXT_VARIABLES.has(name) && !/^GIT_CONFIG_(?:KEY|VALUE)_\d+$/u.test(name),
    ),
  );

const readContext = (directory: string, env: NodeJS.ProcessEnv): readonly string[] => {
  const result = spawnSync(GIT_BIN, ["-C", directory, ...CONTEXT_PATHS], {
    encoding: "utf8",
    env,
  });
  if (result.status !== 0) throw new Error("cannot discover the ordinary Git worktree context");
  const paths = result.stdout.trimEnd().split("\n");
  if (paths.length !== CONTEXT_PATH_COUNT || paths.includes("")) {
    throw new Error("cannot identify the Git worktree, metadata and index");
  }
  try {
    return paths.map((path) => realpathSync(path));
  } catch {
    throw new Error("cannot resolve the Git worktree metadata or index paths");
  }
};

const containsDirectory = (root: string, directory: string): boolean => {
  const path = relative(root, realpathSync(directory));
  return path !== ".." && !path.startsWith(`..${sep}`);
};

/** Equivalent explicit paths are fine, including Git's own linked-worktree index. */
export const checkedGitRoot = (directory: string): string => {
  const ordinary = readContext(directory, defaultEnvironment());
  const effective = readContext(directory, process.env);
  const [root] = ordinary;
  if (
    root === undefined ||
    !containsDirectory(root, directory) ||
    ordinary.join("\0") !== effective.join("\0")
  ) {
    throw new Error(
      "Git context differs from the ordinary worktree or index; clear the override before pushing",
    );
  }
  return root;
};
