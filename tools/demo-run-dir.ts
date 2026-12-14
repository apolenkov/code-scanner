// Creates a fresh private run directory for each demo invocation.
import { chmod, lstat, mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";

const PRIVATE_DIRECTORY_MODE = 0o700;

/** Preflight runs before the persistent root is created. Each successful
 * invocation gets its own directory; prior demos are never overwritten. */
export const createDemoRunDir = async (
  runsRoot: string,
  preflight: () => Promise<void>,
): Promise<string> => {
  await preflight();
  await mkdir(runsRoot, { recursive: true });
  const rootStat = await lstat(runsRoot);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error("demo output root must be a real directory");
  }
  // Unconditional by design: the run root holds scan artefacts, so it is
  // 0700 even when it already existed (mode at creation is not enough).
  await chmod(runsRoot, PRIVATE_DIRECTORY_MODE);
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  return mkdtemp(join(runsRoot, `run-${stamp}-`));
};
