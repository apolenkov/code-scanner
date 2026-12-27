import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { runSteps } from "./runner.ts";
import { runFullSecretScan } from "./secret-scan.ts";
import type { CheckStep } from "./steps.ts";

const step = (overrides: Partial<CheckStep> & Pick<CheckStep, "id" | "phase">): CheckStep => ({
  command: process.execPath,
  args: ["-e", "process.exit(0)"],
  ...overrides,
});

test("runSteps runs phases, reports skips and stops after a failure", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const summary = await runSteps([
      step({ id: "skipped", phase: 1, skipReason: "not needed" }),
      step({ id: "passed", phase: 1, args: ["-e", "process.exit(0)", "arg with space"] }),
      step({ id: "failed", phase: 2, args: ["-e", "process.exit(3)"] }),
      step({ id: "later", phase: 3 }),
    ]);
    expect(summary).toEqual({ passed: ["passed"], failed: ["failed"], skipped: ["skipped"] });
    expect(log).toHaveBeenCalledWith("[skip] skipped: not needed");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("[ok] passed ("));
    expect(error).toHaveBeenCalledWith(expect.stringContaining("[fail] failed exited 3"));
    expect(error).toHaveBeenCalledWith("[stop] later phases skipped after a failed check");
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
});

test("runSteps treats a signaled child as failed", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const summary = await runSteps([
      step({ id: "signaled", phase: 1, args: ["-e", "process.kill(process.pid, 'SIGTERM')"] }),
    ]);
    expect(summary.failed).toEqual(["signaled"]);
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
});

test("runSteps fails when a command cannot be spawned", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const summary = await runSteps([
      step({ id: "missing", phase: 1, command: "/nonexistent-binary-for-test" }),
    ]);
    expect(summary.failed).toEqual(["missing"]);
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
});

const createSecretRepo = (): string => {
  const root = mkdtempSync(join(tmpdir(), "secret-scan-git-"));
  const git = (args: readonly string[]): void => {
    const result = spawnSync("/usr/bin/git", ["-C", root, ...args], { encoding: "utf8" });
    if (result.status !== 0) throw new Error(result.stderr);
  };
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["config", "user.name", "fixture"]);
  writeFileSync(join(root, "clean.txt"), "clean\n");
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "chore: clean"]);
  return root;
};

const fakeGitleaks = (): { readonly dir: string; readonly log: string } => {
  const dir = mkdtempSync(join(tmpdir(), "secret-scan-bin-"));
  const script =
    '#!/bin/sh\nprintf "%s\\n" "$*" >> "$FAKE_GITLEAKS_LOG"\n' +
    'if [ "$1" = "$FAKE_GITLEAKS_FAIL" ]; then exit 1; fi\necho "[]"\nexit 0\n';
  writeFileSync(join(dir, "gitleaks"), script);
  chmodSync(join(dir, "gitleaks"), 0o755);
  return { dir, log: join(dir, "invocations.log") };
};

const withFakeGitleaks = async (
  run: (fake: { readonly dir: string; readonly log: string }) => void | Promise<void>,
): Promise<void> => {
  const fake = fakeGitleaks();
  const oldPath = process.env.PATH;
  try {
    process.env.PATH = `${fake.dir}:${oldPath ?? ""}`;
    process.env.FAKE_GITLEAKS_LOG = fake.log;
    process.env.FAKE_GITLEAKS_FAIL = "";
    await run(fake);
  } finally {
    process.env.PATH = oldPath;
    delete process.env.FAKE_GITLEAKS_LOG;
    delete process.env.FAKE_GITLEAKS_FAIL;
    rmSync(fake.dir, { recursive: true, force: true });
  }
};

test("full secret scan covers the committed tree and Git history", { timeout: 30_000 }, () =>
  withFakeGitleaks((fake) => {
    const root = createSecretRepo();
    try {
      expect(runFullSecretScan(root)).toBe(0);
      const lines = readFileSync(fake.log, "utf8").trim().split("\n");
      expect(lines).toEqual([
        "dir . --no-banner --redact=100 --report-format json --report-path -",
        "git . --no-banner --redact=100 --report-format json --report-path -",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }),
);

test("full secret scan stops on tree and history findings", { timeout: 30_000 }, () =>
  withFakeGitleaks((fake) => {
    const root = createSecretRepo();
    try {
      process.env.FAKE_GITLEAKS_FAIL = "dir";
      expect(runFullSecretScan(root)).toBe(1);
      expect(readFileSync(fake.log, "utf8").trim().split("\n")).toHaveLength(1);
      writeFileSync(fake.log, "");
      process.env.FAKE_GITLEAKS_FAIL = "git";
      expect(runFullSecretScan(root)).toBe(1);
      expect(readFileSync(fake.log, "utf8").trim().split("\n")).toHaveLength(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }),
);

test("full secret scan unshallows a shallow clone before history", { timeout: 30_000 }, () =>
  withFakeGitleaks((fake) => {
    const root = createSecretRepo();
    const cloneRoot = mkdtempSync(join(tmpdir(), "secret-scan-clone-"));
    const clone = join(cloneRoot, "repo");
    try {
      const cloned = spawnSync(
        "/usr/bin/git",
        ["clone", "-q", "--depth", "1", `file://${root}`, clone],
        { encoding: "utf8" },
      );
      expect(cloned.status).toBe(0);
      expect(runFullSecretScan(clone)).toBe(0);
      expect(readFileSync(fake.log, "utf8")).toContain("git . --no-banner");
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(cloneRoot, { recursive: true, force: true });
    }
  }),
);

test("full secret scan fails cleanly when the tree has no HEAD", { timeout: 30_000 }, () =>
  withFakeGitleaks(() => {
    const broken = mkdtempSync(join(tmpdir(), "secret-scan-broken-"));
    try {
      spawnSync("/usr/bin/git", ["-C", broken, "init", "-q", "-b", "main"]);
      expect(runFullSecretScan(broken)).toBe(1);
    } finally {
      rmSync(broken, { recursive: true, force: true });
    }
  }),
);

test("history scan disables diff colors and rejects Git stderr even on scanner success", () =>
  withFakeGitleaks((fake) => {
    const root = createSecretRepo();
    try {
      writeFileSync(
        join(fake.dir, "gitleaks"),
        [
          "#!/bin/sh",
          'test "$1" = git || { echo "[]"; exit 0; }',
          'test "$(git config --get color.diff)" = false || exit 2',
          'echo "stderr is not empty" >&2',
          "exit 0",
        ].join("\n"),
      );
      expect(runFullSecretScan(root)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }));
