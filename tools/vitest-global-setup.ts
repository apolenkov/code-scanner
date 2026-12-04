import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// One throwaway root per vitest invocation: HOME (history defaults to
// os.homedir(), tests must never touch the operator's ~/.code-scanner) and
// TMPDIR (every test mkdtemp lands here). Teardown removes the whole root,
// so a test that forgets its own cleanup cannot leak into the host /tmp.
// Workers spawn after setup and inherit process.env.
export default function setup(): () => void {
  const previousHome = process.env.HOME;
  // eslint-disable-next-line sonarjs/publicly-writable-directories -- the operator's own value, restored on teardown
  const previousTmpdir = process.env.TMPDIR;
  const root = mkdtempSync(join(tmpdir(), "codescan-test-root-"));
  try {
    const home = join(root, "home");
    const tmp = join(root, "tmp");
    // The root is 0700: anything created below it inherits the operator's
    // umask inside a directory nobody else can enter.
    mkdirSync(home, { mode: 0o700 });
    mkdirSync(tmp, { mode: 0o700 });
    process.env.HOME = home;
    // eslint-disable-next-line sonarjs/publicly-writable-directories -- points TMPDIR at a private 0700 mkdtemp directory
    process.env.TMPDIR = tmp;
  } catch (error) {
    // A half-configured run must not leave the root behind.
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return () => {
    // The runner may keep the process alive after teardown: restore what
    // this setup overwrote instead of leaking the sandbox paths.
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    if (previousTmpdir === undefined) {
      // eslint-disable-next-line sonarjs/publicly-writable-directories -- clearing the sandbox override
      delete process.env.TMPDIR;
    } else {
      // eslint-disable-next-line sonarjs/publicly-writable-directories -- restoring the operator's own value
      process.env.TMPDIR = previousTmpdir;
    }
    rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  };
}
