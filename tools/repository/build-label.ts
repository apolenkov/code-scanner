// Build-only metadata shared by the dashboard and the portable viewer.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";

const GIT_TIMEOUT_MS = 10_000;
const gitEnvironment = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

const git = (root: string, args: readonly string[]): string =>
  execFileSync(
    "/usr/bin/git",
    ["--no-replace-objects", "--no-optional-locks", "-C", root, ...args],
    {
      encoding: "utf8",
      env: gitEnvironment(),
      timeout: GIT_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "ignore"],
    },
  ).trim();

const UNKNOWN = "Build unknown";
const SHORT_SHA_LENGTH = 7;
const ISO_MINUTE_LENGTH = 16;

/** Use the commit's UTC time, not the wall clock, for reproducible builds. */
export const buildLabel = (root: string): string => {
  try {
    if (realpathSync(git(root, ["rev-parse", "--show-toplevel"])) !== realpathSync(root)) {
      return UNKNOWN;
    }
    const [sha, time] = git(root, [
      "show",
      "-s",
      "--no-show-signature",
      "--format=%H%n%cI",
      "HEAD",
    ]).split("\n");
    if (sha === undefined || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(sha) || time === undefined)
      return UNKNOWN;
    const stamp = new Date(time).toISOString().slice(0, ISO_MINUTE_LENGTH).replace("T", " ");
    const dirty =
      git(root, [
        "status",
        "--porcelain=v1",
        "--untracked-files=normal",
        "--ignore-submodules=none",
      ]) !== "" || /^[a-zS] /mu.test(git(root, ["ls-files", "-v"]));
    return `Build ${sha.slice(0, SHORT_SHA_LENGTH)} · ${stamp} UTC${dirty ? " dirty" : ""}`;
  } catch {
    // No usable Git metadata (for example a source archive). Never guess.
    return UNKNOWN;
  }
};
