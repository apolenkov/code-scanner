// Vitest global setup that isolates HOME and TMPDIR for every run.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const isolateEnvironment = (root: string): void => {
  const home = join(root, "home");
  const tmp = join(root, "tmp");
  // The root is 0700: anything created below it inherits the operator's
  // umask inside a directory nobody else can enter.
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(tmp, { mode: 0o700 });
  process.env.HOME = home;
  process.env.TMPDIR = tmp;
};

const restoreEnvironment = (
  previousHome: string | undefined,
  previousTmpdir: string | undefined,
): void => {
  if (previousHome === undefined) {
    delete process.env.HOME;
  } else {
    process.env.HOME = previousHome;
  }
  if (previousTmpdir === undefined) {
    delete process.env.TMPDIR;
  } else {
    process.env.TMPDIR = previousTmpdir;
  }
};

// One throwaway root per vitest invocation: HOME (history defaults to
// os.homedir(), tests must never touch the operator's ~/.code-scanner) and
// TMPDIR (every test mkdtemp lands here). Teardown removes the whole root,
// so a test that forgets its own cleanup cannot leak into the host /tmp.
// Workers spawn after setup and inherit process.env.
export const setup = (): (() => void) => {
  const previousHome = process.env.HOME;
  const previousTmpdir = process.env.TMPDIR;
  const root = mkdtempSync(join(tmpdir(), "codescan-test-root-"));
  try {
    isolateEnvironment(root);
  } catch (error) {
    // A half-configured run must not leave the root behind.
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return () => {
    // The runner may keep the process alive after teardown: restore what
    // this setup overwrote instead of leaking the sandbox paths.
    restoreEnvironment(previousHome, previousTmpdir);
    rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  };
};
