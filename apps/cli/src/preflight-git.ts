// Preflight of the scan target: it exists and git can read it.

import type { PreflightDeps } from "./preflight.js";

/** Returns the target issue or undefined. A missing target dir makes the
 * git spawn fail with ENOENT, which would read as a missing git executable,
 * so the dir is checked first. */
export const gitTargetIssue = async (
  targetDir: string,
  deps: Pick<PreflightDeps, "exec" | "exists">,
): Promise<string | undefined> => {
  if (!(await deps.exists(targetDir)))
    return `preflight: "${targetDir}" does not exist`;
  const git = await deps.exec(
    "git",
    ["-c", "core.fsmonitor=false", "rev-parse", "--is-inside-work-tree"],
    targetDir,
  );
  if (git.ok) return undefined;
  return git.reason === "not-found"
    ? "preflight: git executable not found — install git"
    : `preflight: "${targetDir}" is not a readable git repository (git rev-parse failed: ${git.detail})`;
};
