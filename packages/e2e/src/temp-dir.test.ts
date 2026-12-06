import { spawn, spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  stat,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { removeTempDir } from "./temp-dir.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(removeTempDir));
});

const hostRoot = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "witness-fixture-"));
  roots.push(root);
  return root;
};
/** The witness checks only the run directory it is given; `root` is the
 * shared tmpdir it must not read. */
const witness = (root: string, runDir: string) =>
  spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./temp-dir.ts", import.meta.url)), runDir],
    {
      env: { PATH: process.env.PATH, TMPDIR: root },
      encoding: "utf8",
    },
  );

describe("e2e leftover witness", () => {
  it.each(["codescan-e2e-crashed", "code-scanner-scale-crashed"])(
    "reports %s inside a crashed Vitest sandbox of the run directory",
    async (name) => {
      const root = await hostRoot();
      const runDir = join(root, "cs-e2e-run-own");
      const path = join(runDir, "codescan-test-root-crashed", "tmp", name);
      await mkdir(path, { recursive: true });
      const result = witness(root, runDir);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(path);
    },
  );
  it("reports direct leftovers and ignores clean sandboxes and foreign directories", async () => {
    const root = await hostRoot();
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
  it("does not count e2e directories of another run in the shared tmpdir", async () => {
    const root = await hostRoot();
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
  it("refuses to scan the shared tmpdir when no run directory is given", async () => {
    const root = await hostRoot();
    await mkdir(join(root, "codescan-e2e-foreign"));
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("./temp-dir.ts", import.meta.url))],
      { env: { PATH: process.env.PATH, TMPDIR: root }, encoding: "utf8" },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("run directory");
  });
  it("does not follow sandbox or tmp symlinks outside the run directory", async () => {
    const root = await hostRoot();
    const runDir = join(root, "cs-e2e-run-own");
    const outside = await hostRoot();
    await mkdir(runDir);
    await mkdir(join(outside, "tmp", "codescan-e2e-external"), {
      recursive: true,
    });
    await symlink(outside, join(runDir, "codescan-test-root-link"));
    await mkdir(join(runDir, "codescan-test-root-real"));
    await symlink(
      join(outside, "tmp"),
      join(runDir, "codescan-test-root-real", "tmp"),
    );
    expect(witness(root, runDir).status).toBe(0);
  });
});

const SCRIPT = fileURLToPath(new URL("./temp-dir.ts", import.meta.url));
/** Runs `node -e childSource` through the runner, with `root` as the shared tmpdir. */
const runScoped = (root: string, childSource: string) =>
  spawnSync(
    process.execPath,
    [SCRIPT, "--run", process.execPath, "-e", childSource],
    { env: { PATH: process.env.PATH, TMPDIR: root }, encoding: "utf8" },
  );
const runDirs = async (root: string): Promise<string[]> =>
  (await readdir(root)).filter((name) => name.startsWith("cs-e2e-run-"));

const LEAK = `require("node:fs").mkdirSync(process.env.TMPDIR + "/codescan-e2e-leak")`;

describe("e2e run-scoped runner", () => {
  it("gives the command a private run directory as TMPDIR and removes it when clean", async () => {
    const root = await hostRoot();
    const result = runScoped(
      root,
      `process.stdout.write(process.env.TMPDIR ?? "")`,
    );
    expect(result.status).toBe(0);
    expect(result.stdout.startsWith(join(root, "cs-e2e-run-"))).toBe(true);
    expect(await runDirs(root)).toEqual([]);
  });
  it("does not count e2e directories of another run in the shared tmpdir", async () => {
    const root = await hostRoot();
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
  it("keeps the run directory, names the leftover and exits 1", async () => {
    const root = await hostRoot();
    const result = runScoped(root, LEAK);
    const [dir] = await runDirs(root);
    expect(result.status).toBe(1);
    expect(dir).toBeDefined();
    expect(result.stderr).toContain(join(root, dir ?? "", "codescan-e2e-leak"));
  });
  it("passes on the exit code of the command and cleans a clean run directory", async () => {
    const root = await hostRoot();
    expect(runScoped(root, "process.exit(3)").status).toBe(3);
    expect(await runDirs(root)).toEqual([]);
  });
  it("reports leftovers even when the command failed", async () => {
    const root = await hostRoot();
    const result = runScoped(root, `${LEAK}; process.exit(3)`);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain("codescan-e2e-leak");
    expect(await runDirs(root)).toHaveLength(1);
  });
  it("reports a command that cannot start and leaves no directory", async () => {
    const root = await hostRoot();
    const result = spawnSync(
      process.execPath,
      [SCRIPT, "--run", "cs-e2e-no-such-command"],
      { env: { PATH: process.env.PATH, TMPDIR: root }, encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("failed to start");
    expect(await runDirs(root)).toEqual([]);
  });
  it.each(["SIGTERM", "SIGHUP"] as const)(
    "passes %s on to the command and removes a clean run directory",
    async (signal) => {
      const root = await hostRoot();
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
    },
    20_000,
  );
  it("refuses --run without a command", async () => {
    const root = await hostRoot();
    const result = spawnSync(process.execPath, [SCRIPT, "--run"], {
      env: { PATH: process.env.PATH, TMPDIR: root },
      encoding: "utf8",
    });
    expect(result.status).toBe(2);
    expect(await runDirs(root)).toEqual([]);
  });
});
