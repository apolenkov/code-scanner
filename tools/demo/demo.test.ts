// Tests for the demo command entry point and comparison output.
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadDemoEnvironment: vi.fn(),
  preflightDemo: vi.fn(),
  executeDemoScan: vi.fn(),
  warnDemoMode: vi.fn(),
  listDemoFixturePaths: vi.fn(),
  createBeforeDemoCommit: vi.fn(),
  createAfterDemoCommit: vi.fn(),
  createDemoRunDir: vi.fn(),
}));

vi.mock("./demo-runtime.js", () => ({
  loadDemoEnvironment: mocks.loadDemoEnvironment,
  preflightDemo: mocks.preflightDemo,
  executeDemoScan: mocks.executeDemoScan,
  warnDemoMode: mocks.warnDemoMode,
}));
vi.mock("./fixture/demo-git.js", () => ({
  listDemoFixturePaths: mocks.listDemoFixturePaths,
  createBeforeDemoCommit: mocks.createBeforeDemoCommit,
  createAfterDemoCommit: mocks.createAfterDemoCommit,
}));
vi.mock("./demo-run-dir.js", () => ({
  createDemoRunDir: mocks.createDemoRunDir,
}));

import { main } from "./demo.js";
import { DEMO_EXPECTED_FILE_COUNT, DEMO_WORK_ROOT } from "./demo-paths.js";
import type { DemoRunSummary } from "./report/demo-report.js";

const PATHS = Array.from(
  { length: DEMO_EXPECTED_FILE_COUNT },
  (_, index) => `file-${String(index)}.txt`,
);
const PRIVATE_FILE_MODE = 0o600;
const PERMISSION_BITS = 0o777;

const summary = (
  findings: number,
  usage: Record<string, unknown>,
  mode: "full" | "local" = "full",
): DemoRunSummary => ({
  gitSha: "sha",
  mode,
  counts: { findings },
  coverage: {},
  piProvenance: null,
  files: [],
  findings: [],
  sources: { detectors: {}, engines: {} },
  usage,
  detectorVersions: [],
  deduplication: { eligiblePaths: 0, contentGroups: 0, duplicateGroups: 0 },
});

const piUsage = (calls: number, attempts: number, input: number) => ({
  piCalls: calls,
  piAttempts: attempts,
  piTokens: { input, output: input * 2 },
});

const prepareRunDir = async (): Promise<string> => {
  const runDir = await mkdtemp(join(tmpdir(), "code-scanner-demo-main-"));
  onTestFinished(async () => {
    await rm(runDir, { recursive: true, force: true });
  });
  mocks.createDemoRunDir.mockImplementation(
    async (_root: string, preflight: () => Promise<void>) => {
      await preflight();
      return runDir;
    },
  );
  return runDir;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.listDemoFixturePaths.mockResolvedValue(PATHS);
  mocks.createBeforeDemoCommit.mockResolvedValue("before-sha");
  mocks.createAfterDemoCommit.mockResolvedValue("after-sha");
  mocks.executeDemoScan
    .mockResolvedValueOnce(summary(7, piUsage(2, 3, 100)))
    .mockResolvedValueOnce(summary(1, piUsage(1, 1, 10)));
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const expectScanCalls = (runDir: string): void => {
  const [first, second] = mocks.executeDemoScan.mock.calls.map(
    ([scan]) => scan as Record<string, unknown>,
  );
  expect(first).toMatchObject({
    mode: "full",
    repoDir: join(runDir, "repo"),
    reportDir: join(runDir, "before"),
    historyPath: join(runDir, "history.db"),
    gitSha: "before-sha",
    paths: PATHS,
    requireOssHits: true,
    requirePiCall: true,
  });
  expect(second).toMatchObject({
    reportDir: join(runDir, "after"),
    gitSha: "after-sha",
    requireOssHits: false,
    requirePiCall: false,
  });
};

const expectComparisonFile = async (runDir: string): Promise<void> => {
  const comparisonPath = join(runDir, "comparison.json");
  const comparison: unknown = JSON.parse(await readFile(comparisonPath, "utf8"));
  expect(comparison).toMatchObject({
    schemaVersion: 1,
    runId: basename(runDir),
    mode: "full",
    target: join(runDir, "repo"),
    totalPiUsage: {
      calls: 3,
      attempts: 4,
      tokens: { input: 110, output: 220 },
    },
    reports: { before: "before/index.html", after: "after/index.html" },
    gitShas: { before: "before-sha", after: "after-sha" },
  });
  expect((await stat(comparisonPath)).mode & PERMISSION_BITS).toBe(PRIVATE_FILE_MODE);
  expectCompletionLog();
};

const expectCompletionLog = (): void => {
  const output = vi
    .mocked(console.log)
    .mock.calls.map(([line]) => String(line))
    .join("\n");
  expect(output).toContain("Before before-sha: 7 findings.");
  expect(output).toContain("After  after-sha: 1 findings.");
  expect(output).toContain("3 calls (4 attempts), 110 input + 220 output");
};

describe("demo main", () => {
  it("scans before and after, writes a private comparison and reports totals", async () => {
    const runDir = await prepareRunDir();
    await main("full");

    expect(mocks.loadDemoEnvironment).toHaveBeenCalledOnce();
    expect(mocks.warnDemoMode).toHaveBeenCalledWith("full");
    expect(mocks.createDemoRunDir).toHaveBeenCalledWith(DEMO_WORK_ROOT, expect.any(Function));
    expect(mocks.preflightDemo).toHaveBeenCalledWith("full", process.env);
    expectScanCalls(runDir);
    await expectComparisonFile(runDir);
  });

  it("does not require a Pi call in local mode", async () => {
    await prepareRunDir();
    mocks.executeDemoScan.mockReset();
    mocks.executeDemoScan
      .mockResolvedValueOnce(summary(2, piUsage(0, 0, 0), "local"))
      .mockResolvedValueOnce(summary(0, piUsage(0, 0, 0), "local"));

    await main("local");

    expect(mocks.executeDemoScan.mock.calls[0]?.[0]).toMatchObject({
      mode: "local",
      requirePiCall: false,
    });
  });
});

describe("demo main arguments", () => {
  it("defaults to the first command-line argument", async () => {
    await prepareRunDir();
    const argv = vi.spyOn(process, "argv", "get").mockReturnValue(["node", "x", "local"]);

    await main();

    expect(mocks.warnDemoMode).toHaveBeenCalledWith("local");
    argv.mockRestore();
  });
});

describe("demo main validation", () => {
  it("rejects an unknown mode before touching anything", async () => {
    await expect(main("bogus")).rejects.toThrow("unknown demo mode: bogus");
    expect(mocks.createDemoRunDir).not.toHaveBeenCalled();
  });

  it("rejects a fixture with an unexpected number of paths", async () => {
    await prepareRunDir();
    mocks.listDemoFixturePaths.mockResolvedValue(PATHS.slice(1));

    await expect(main("full")).rejects.toThrow(
      `expected ${String(DEMO_EXPECTED_FILE_COUNT)} paths, found ${String(DEMO_EXPECTED_FILE_COUNT - 1)}`,
    );
    expect(mocks.createBeforeDemoCommit).not.toHaveBeenCalled();
  });

  it("rejects identical before and after commits", async () => {
    await prepareRunDir();
    mocks.createAfterDemoCommit.mockResolvedValue("before-sha");

    await expect(main("full")).rejects.toThrow("different Git SHAs");
    expect(mocks.executeDemoScan).toHaveBeenCalledOnce();
  });

  it("rejects scans whose Pi model changed between runs", async () => {
    await prepareRunDir();
    mocks.executeDemoScan.mockReset();
    mocks.executeDemoScan
      .mockResolvedValueOnce(summary(1, piUsage(1, 1, 1)))
      .mockResolvedValueOnce(summary(1, piUsage(1, 1, 1), "local"));

    await expect(main("full")).rejects.toThrow("mode changed");
  });
});

describe("demo main summary counters", () => {
  it.each([
    ["a missing counter", { piAttempts: 1, piTokens: { input: 1, output: 1 } }],
    [
      "a non-finite counter",
      { piCalls: Number.NaN, piAttempts: 1, piTokens: { input: 1, output: 1 } },
    ],
    ["a missing token record", { piCalls: 1, piAttempts: 1 }],
  ])("rejects a summary with %s", async (_label, usage) => {
    await prepareRunDir();
    mocks.executeDemoScan.mockReset();
    mocks.executeDemoScan
      .mockResolvedValueOnce(summary(1, usage))
      .mockResolvedValueOnce(summary(1, piUsage(1, 1, 1)));

    await expect(main("full")).rejects.toThrow(/is not a finite number/);
  });
});

describe("demo entry point", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("reports a failing run on stderr and sets the exit code", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stubProcess = {
      ...process,
      argv: [
        process.argv[0] ?? "node",
        fileURLToPath(new URL("./demo.ts", import.meta.url)),
        "bogus",
      ],
      exitCode: undefined,
    };
    vi.stubGlobal("process", stubProcess);

    // The static import above already evaluated the module with a different argv.
    vi.resetModules();
    await import("./demo.js");
    await vi.waitFor(() => {
      expect(stubProcess.exitCode).toBe(1);
    });

    expect(error).toHaveBeenCalledWith("unknown demo mode: bogus");
  });
});
