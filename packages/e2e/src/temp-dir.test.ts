import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { removeTempDir } from "./temp-dir.js";

const withRoot = async (body: (root: string) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "witness-fixture-"));
  try {
    await body(root);
  } finally {
    await removeTempDir(root);
  }
};

/** The witness checks only the run directory it is given; `root` is the
 * shared tmpdir it must not read. */
const witness = (root: string, runDir: string) =>
  spawnSync(process.execPath, [fileURLToPath(new URL("./temp-dir.ts", import.meta.url)), runDir], {
    env: { PATH: process.env.PATH, TMPDIR: root },
    encoding: "utf8",
  });

const SCRIPT = fileURLToPath(new URL("./temp-dir.ts", import.meta.url));
/** Runs `node -e childSource` through the runner, with `root` as the shared tmpdir. */
const runScoped = (root: string, childSource: string) =>
  spawnSync(process.execPath, [SCRIPT, "--run", process.execPath, "-e", childSource], {
    env: { PATH: process.env.PATH, TMPDIR: root },
    encoding: "utf8",
  });
const runDirs = async (root: string): Promise<string[]> =>
  (await readdir(root)).filter((name) => name.startsWith("cs-e2e-run-"));

const LEAK = `require("node:fs").mkdirSync(process.env.TMPDIR + "/codescan-e2e-leak")`;

const crashedSandboxTest = (): void => {
  it.each(["codescan-e2e-crashed", "code-scanner-scale-crashed"])(
    "reports %s inside a crashed Vitest sandbox of the run directory",
    async (name) => {
      await withRoot(async (root) => {
        const runDir = join(root, "cs-e2e-run-own");
        const path = join(runDir, "codescan-test-root-crashed", "tmp", name);
        await mkdir(path, { recursive: true });
        const result = witness(root, runDir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(path);
      });
    },
  );
};

const directLeftoversTest = (): void => {
  it("reports direct leftovers and ignores clean sandboxes and foreign directories", async () => {
    await withRoot(async (root) => {
      const runDir = join(root, "cs-e2e-run-own");
      await mkdir(join(runDir, "codescan-test-root-clean", "tmp", "foreign"), {
        recursive: true,
      });
      expect(witness(root, runDir).status).toBe(0);
      const path = join(runDir, "codescan-e2e-direct");
      await mkdir(path);
      const result = witness(root, runDir);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(path);
    });
  });
};

const sharedTmpdirTest = (): void => {
  it("does not count e2e directories of another run in the shared tmpdir", async () => {
    await withRoot(async (root) => {
      const runDir = join(root, "cs-e2e-run-own");
      await mkdir(runDir);
      const foreign = [
        join(root, "codescan-e2e-foreign-direct"),
        join(root, "code-scanner-gitleaks-foreign"),
        join(root, "cs-e2e-run-other", "codescan-e2e-foreign-nested"),
        join(root, "codescan-test-root-live", "tmp", "codescan-e2e-live"),
        join(root, "codescan-test-root-live", "tmp", "codescan-pi-profile-live"),
      ];
      await Promise.all(foreign.map((p) => mkdir(p, { recursive: true })));
      const result = witness(root, runDir);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      await Promise.all(
        foreign.map(async (p) => {
          await expect(stat(p)).resolves.toBeDefined();
        }),
      );
    });
  });
};

const noRunDirTest = (): void => {
  it("refuses to scan the shared tmpdir when no run directory is given", async () => {
    await withRoot(async (root) => {
      await mkdir(join(root, "codescan-e2e-foreign"));
      const result = spawnSync(
        process.execPath,
        [fileURLToPath(new URL("./temp-dir.ts", import.meta.url))],
        { env: { PATH: process.env.PATH, TMPDIR: root }, encoding: "utf8" },
      );
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("run directory");
    });
  });
};

const symlinkEscapeTest = (): void => {
  it("does not follow sandbox or tmp symlinks outside the run directory", async () => {
    await withRoot(async (root) => {
      const runDir = join(root, "cs-e2e-run-own");
      const outside = await mkdtemp(join(tmpdir(), "witness-fixture-"));
      try {
        await mkdir(runDir);
        await mkdir(join(outside, "tmp", "codescan-e2e-external"), {
          recursive: true,
        });
        await symlink(outside, join(runDir, "codescan-test-root-link"));
        await mkdir(join(runDir, "codescan-test-root-real"));
        await symlink(join(outside, "tmp"), join(runDir, "codescan-test-root-real", "tmp"));
        expect(witness(root, runDir).status).toBe(0);
      } finally {
        await removeTempDir(outside);
      }
    });
  });
};

const privateRunDirTest = (): void => {
  it("gives the command a private run directory as TMPDIR and removes it when clean", async () => {
    await withRoot(async (root) => {
      const result = runScoped(root, `process.stdout.write(process.env.TMPDIR ?? "")`);
      expect(result.status).toBe(0);
      expect(result.stdout.startsWith(join(root, "cs-e2e-run-"))).toBe(true);
      expect(await runDirs(root)).toEqual([]);
    });
  });
};

const runnerSharedTmpdirTest = (): void => {
  it("runner does not count e2e directories of another run in the shared tmpdir", async () => {
    await withRoot(async (root) => {
      const foreign = [
        join(root, "codescan-e2e-foreign-direct"),
        join(root, "codescan-test-root-live", "tmp", "codescan-e2e-live"),
      ];
      await Promise.all(foreign.map((p) => mkdir(p, { recursive: true })));
      const result = runScoped(root, "");
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      await Promise.all(
        foreign.map(async (p) => {
          await expect(stat(p)).resolves.toBeDefined();
        }),
      );
    });
  });
};

const leftoverExitTest = (): void => {
  it("keeps the run directory, names the leftover and exits 1", async () => {
    await withRoot(async (root) => {
      const result = runScoped(root, LEAK);
      const [dir] = await runDirs(root);
      expect(result.status).toBe(1);
      expect(dir).toBeDefined();
      expect(result.stderr).toContain(join(root, dir ?? "", "codescan-e2e-leak"));
    });
  });
};

const exitCodeTest = (): void => {
  it("passes on the exit code of the command and cleans a clean run directory", async () => {
    await withRoot(async (root) => {
      expect(runScoped(root, "process.exit(3)").status).toBe(3);
      expect(await runDirs(root)).toEqual([]);
    });
  });
};

const failedCommandLeftoversTest = (): void => {
  it("reports leftovers even when the command failed", async () => {
    await withRoot(async (root) => {
      const result = runScoped(root, `${LEAK}; process.exit(3)`);
      expect(result.status).toBe(3);
      expect(result.stderr).toContain("codescan-e2e-leak");
      expect(await runDirs(root)).toHaveLength(1);
    });
  });
};

const startFailureTest = (): void => {
  it("reports a command that cannot start and leaves no directory", async () => {
    await withRoot(async (root) => {
      const result = spawnSync(process.execPath, [SCRIPT, "--run", "cs-e2e-no-such-command"], {
        env: { PATH: process.env.PATH, TMPDIR: root },
        encoding: "utf8",
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("failed to start");
      expect(await runDirs(root)).toEqual([]);
    });
  });
};

const signalRun = async (root: string, signal: "SIGTERM" | "SIGHUP"): Promise<void> => {
  const runner = spawn(
    process.execPath,
    [
      SCRIPT,
      "--run",
      process.execPath,
      "-e",
      `require("node:fs").writeFileSync(process.env.TMPDIR + "/pid", String(process.pid)); setInterval(() => undefined, 1000)`,
    ],
    { env: { PATH: process.env.PATH, TMPDIR: root }, stdio: "ignore" },
  );
  const closed = new Promise<number | null>((resolve) => {
    runner.on("close", resolve);
  });
  const commandPid = await vi.waitFor(
    async () => {
      const [dir] = await runDirs(root);
      return Number(await readFile(join(root, dir ?? "", "pid"), "utf8"));
    },
    { timeout: 15_000, interval: 50 },
  );
  runner.kill(signal);
  expect(await closed).toBe(1);
  expect(() => process.kill(commandPid, 0)).toThrow();
  expect(await runDirs(root)).toEqual([]);
};

const signalTest = (): void => {
  it.each(["SIGTERM", "SIGHUP"] as const)(
    "passes %s on to the command and removes a clean run directory",
    async (signal) => {
      await withRoot(async (root) => {
        await signalRun(root, signal);
      });
    },
    20_000,
  );
};

const missingCommandTest = (): void => {
  it("refuses --run without a command", async () => {
    await withRoot(async (root) => {
      const result = spawnSync(process.execPath, [SCRIPT, "--run"], {
        env: { PATH: process.env.PATH, TMPDIR: root },
        encoding: "utf8",
      });
      expect(result.status).toBe(2);
      expect(await runDirs(root)).toEqual([]);
    });
  });
};

describe("e2e leftover witness", () => {
  crashedSandboxTest();
  directLeftoversTest();
  sharedTmpdirTest();
  noRunDirTest();
  symlinkEscapeTest();
});

describe("e2e run-scoped runner", () => {
  privateRunDirTest();
  runnerSharedTmpdirTest();
  leftoverExitTest();
  exitCodeTest();
  failedCommandLeftoversTest();
  startFailureTest();
  signalTest();
  missingCommandTest();
});
