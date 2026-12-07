import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  access: vi.fn(),
  runPreflight: vi.fn(),
  readConfigFile: vi.fn(),
  summarizeDemoRun: vi.fn(),
}));

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: mocks.spawn,
}));
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  access: mocks.access,
}));
vi.mock("@codescan/core", () => ({
  OSS_TOOLS: ["oss-tool"],
  readConfigFile: mocks.readConfigFile,
}));
vi.mock("@codescan/detectors", () => ({
  piProfileDir: () => "/synthetic/pi-profile",
  AGW_BASE_URL_ENV: "AGW_BASE_URL",
}));
vi.mock("../apps/cli/src/preflight.js", () => ({
  runPreflight: mocks.runPreflight,
}));
vi.mock("../apps/cli/src/ui/preflight.js", () => ({
  createUiPreflightDeps: (env: unknown) => ({ env }),
}));
vi.mock("./demo-report.js", () => ({
  summarizeDemoRun: mocks.summarizeDemoRun,
}));

import { CORPORATE_STREAMS_WARNING } from "./demo-config.js";
import { DEMO_CLI_PATH, DEMO_DOMAIN_FILE } from "./demo-paths.js";
import {
  executeDemoScan,
  loadDemoEnvironment,
  preflightDemo,
  warnDemoMode,
} from "./demo-runtime.js";

const FULL_ENV = {
  AGW_API_KEY: "agw-key",
  AGW_USER_ID: "agw-user",
  DEMO_CONFIG_PATH: "/synthetic/pi.config.json",
  AGW_BASE_URL: "https://agw.example.invalid/v1",
};

const ownedRoots: string[] = [];

beforeEach(() => {
  mocks.spawn.mockReset();
  mocks.access.mockReset().mockResolvedValue(undefined);
  mocks.runPreflight.mockReset().mockResolvedValue({ issues: [] });
  mocks.readConfigFile.mockReset().mockResolvedValue(undefined);
  mocks.summarizeDemoRun
    .mockReset()
    .mockImplementation((input: unknown) => input);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(
    ownedRoots
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

const tempRoot = async (): Promise<string> => {
  const path = await mkdtemp(join(tmpdir(), "code-scanner-demo-runtime-"));
  ownedRoots.push(path);
  return path;
};

/** Makes the next spawned child finish with the given outcome. */
const spawnEnding = (
  outcome: { code: number | null; signal: NodeJS.Signals | null } | Error,
): void => {
  mocks.spawn.mockImplementationOnce(() => {
    const child = new EventEmitter();
    queueMicrotask(() =>
      outcome instanceof Error
        ? child.emit("error", outcome)
        : child.emit("close", outcome.code, outcome.signal),
    );
    return child;
  });
};

describe("loadDemoEnvironment", () => {
  it("tolerates a missing .env file", () => {
    vi.spyOn(process, "loadEnvFile").mockImplementation(() => {
      throw Object.assign(new Error("absent"), { code: "ENOENT" });
    });

    expect(() => loadDemoEnvironment()).not.toThrow();
  });

  it("surfaces any other .env read failure", () => {
    vi.spyOn(process, "loadEnvFile").mockImplementation(() => {
      throw Object.assign(new Error("denied"), { code: "EACCES" });
    });

    expect(() => loadDemoEnvironment()).toThrow("denied");
  });
});

describe("preflightDemo", () => {
  it("passes when the CLI is built and no preflight issue is reported", async () => {
    await expect(preflightDemo("local", {})).resolves.toBeUndefined();

    expect(mocks.runPreflight).toHaveBeenCalledWith(
      expect.objectContaining({ streams: ["oss"] }),
      expect.anything(),
    );
  });

  it("asks for a build when the CLI is missing", async () => {
    mocks.access.mockRejectedValue(new Error("ENOENT"));

    await expect(preflightDemo("local", {})).rejects.toThrow("run pnpm build");
    expect(mocks.runPreflight).not.toHaveBeenCalled();
  });

  it("checks the pi section of the config in full mode, not a deferred one", async () => {
    await preflightDemo("full", FULL_ENV);
    const [input] = mocks.runPreflight.mock.calls[0] as [
      { piProvider?: unknown; piProviderDeferred?: unknown },
    ];
    expect(input.piProvider).toEqual({});
    expect(input.piProviderDeferred).toBeUndefined();
  });

  it("joins the preflight issues into one error", async () => {
    mocks.runPreflight.mockResolvedValue({ issues: ["git missing", "no pi"] });

    await expect(preflightDemo("full", FULL_ENV)).rejects.toThrow(
      "git missing\nno pi",
    );
  });
});

describe("warnDemoMode", () => {
  it("states that local mode runs no corporate streams", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    warnDemoMode("local");

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("OSS-only"));
  });

  it("warns that full mode sends fixture text to corporate services", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    warnDemoMode("full");

    expect(warn).toHaveBeenCalledWith(CORPORATE_STREAMS_WARNING);
  });
});

describe("executeDemoScan", () => {
  const prepare = async () => {
    const root = await tempRoot();
    const repoDir = join(root, "repo");
    const reportDir = join(root, "report");
    await mkdir(repoDir);
    await mkdir(reportDir);
    await writeFile(join(repoDir, "a.txt"), "same");
    await writeFile(join(repoDir, "b.txt"), "same");
    await writeFile(join(reportDir, "summary.json"), '{"s":1}');
    await writeFile(join(reportDir, "findings.json"), '{"f":2}');
    return { root, repoDir, reportDir };
  };

  const input = (
    dirs: { repoDir: string; reportDir: string; root: string },
    extra: Record<string, unknown> = {},
  ) =>
    ({
      mode: "local",
      repoDir: dirs.repoDir,
      reportDir: dirs.reportDir,
      historyPath: join(dirs.root, "history.db"),
      gitSha: "abc123",
      paths: ["a.txt", "b.txt"],
      requireOssHits: true,
      requirePiCall: false,
      ...extra,
    }) as const;

  it("runs the local scan without credentials and summarises the reports", async () => {
    const dirs = await prepare();
    vi.stubEnv("TEST_PI_API_KEY", "must-not-leak");
    spawnEnding({ code: 0, signal: null });

    const summary = await executeDemoScan(input(dirs));

    const [command, args, options] = mocks.spawn.mock.calls[0] as [
      string,
      string[],
      { cwd: string; env: Record<string, string>; shell: boolean },
    ];
    expect(command).toBe(process.execPath);
    expect(args).toEqual([
      DEMO_CLI_PATH,
      "scan",
      dirs.repoDir,
      "--streams",
      "oss",
      "--domains-file",
      DEMO_DOMAIN_FILE,
      "--out",
      dirs.reportDir,
      "--no-fail",
    ]);
    expect(options.cwd).toBe(dirs.repoDir);
    expect(options.shell).toBe(false);
    expect(options.env.CODESCAN_HISTORY_PATH).toBe(
      join(dirs.root, "history.db"),
    );
    expect(options.env.TEST_PI_API_KEY).toBeUndefined();
    expect(summary).toMatchObject({
      mode: "local",
      gitSha: "abc123",
      expectedPaths: ["a.txt", "b.txt"],
      // Identical content collapses into one group.
      contentGroupCount: 1,
      requireOssHits: true,
      requirePiCall: false,
      summary: { s: 1 },
      findingsDocument: { f: 2 },
    });
  });

  it("keeps the developer's NO_PROXY out of the local demo scan", async () => {
    const dirs = await prepare();
    vi.stubEnv("NO_PROXY", ".internal.example,10.0.0.0/8");
    vi.stubEnv("no_proxy", ".lower.example");
    spawnEnding({ code: 0, signal: null });

    await executeDemoScan(input(dirs));

    const [, , options] = mocks.spawn.mock.calls[0] as [
      string,
      string[],
      { env: Record<string, string> },
    ];
    expect(options.env).not.toHaveProperty("NO_PROXY");
    expect(options.env).not.toHaveProperty("no_proxy");
  });

  it("passes NO_PROXY to the full demo scan", async () => {
    const dirs = await prepare();
    for (const [key, value] of Object.entries(FULL_ENV)) {
      vi.stubEnv(key, value);
    }
    vi.stubEnv("NO_PROXY", ".internal.example");
    vi.stubEnv("no_proxy", ".lower.example");
    spawnEnding({ code: 0, signal: null });

    await executeDemoScan(
      input(dirs, { mode: "full", configPath: "/synthetic/config.yml" }),
    );

    const [, , options] = mocks.spawn.mock.calls[0] as [
      string,
      string[],
      { env: Record<string, string> },
    ];
    expect(options.env.NO_PROXY).toBe(".internal.example");
    expect(options.env.no_proxy).toBe(".lower.example");
  });

  it("passes corporate credentials and the config path in full mode", async () => {
    const dirs = await prepare();
    for (const [key, value] of Object.entries(FULL_ENV)) {
      vi.stubEnv(key, value);
    }
    spawnEnding({ code: 0, signal: null });

    await executeDemoScan(
      input(dirs, { mode: "full", configPath: "/synthetic/config.yml" }),
    );

    const [, args, options] = mocks.spawn.mock.calls[0] as [
      string,
      string[],
      { env: Record<string, string> },
    ];
    expect(args).toEqual(
      expect.arrayContaining([
        "agw,oss,pi",
        "--config",
        "/synthetic/config.yml",
      ]),
    );
    expect(options.env).toMatchObject(FULL_ENV);
  });

  it("forwards the key variable the scan config names, and only that one", async () => {
    const dirs = await prepare();
    for (const [key, value] of Object.entries(FULL_ENV)) {
      vi.stubEnv(key, value);
    }
    vi.stubEnv("TEST_PI_API_KEY", "pi-key");
    vi.stubEnv("OTHER_SECRET", "must-not-pass");
    mocks.readConfigFile.mockResolvedValue({
      piProvider: { apiKeyEnv: "TEST_PI_API_KEY" },
    });
    spawnEnding({ code: 0, signal: null });

    await executeDemoScan(
      input(dirs, { mode: "full", configPath: "/synthetic/config.yml" }),
    );

    const [, , options] = mocks.spawn.mock.calls[0] as [
      string,
      string[],
      { env: Record<string, string> },
    ];
    expect(options.env.TEST_PI_API_KEY).toBe("pi-key");
    expect(options.env.OTHER_SECRET).toBeUndefined();
  });

  it.each([
    [{ code: 3, signal: null }, "exited with code 3"],
    [{ code: null, signal: null }, "exited with code unknown"],
    [{ code: null, signal: "SIGKILL" }, "terminated by SIGKILL"],
  ] as const)("fails when the CLI ends as %j", async (outcome, message) => {
    const dirs = await prepare();
    spawnEnding(outcome);

    await expect(executeDemoScan(input(dirs))).rejects.toThrow(message);
  });

  it("fails when the CLI cannot be started", async () => {
    const dirs = await prepare();
    spawnEnding(new Error("spawn failed"));

    await expect(executeDemoScan(input(dirs))).rejects.toThrow("spawn failed");
  });

  it("names the report that is missing", async () => {
    const dirs = await prepare();
    await rm(join(dirs.reportDir, "summary.json"));
    spawnEnding({ code: 0, signal: null });

    await expect(executeDemoScan(input(dirs))).rejects.toThrow(
      /cannot read .*summary\.json/,
    );
  });

  it("names the report that is not valid JSON", async () => {
    const dirs = await prepare();
    await writeFile(join(dirs.reportDir, "findings.json"), "{broken");
    spawnEnding({ code: 0, signal: null });

    await expect(executeDemoScan(input(dirs))).rejects.toThrow(
      /findings\.json is not valid JSON/,
    );
  });
});
