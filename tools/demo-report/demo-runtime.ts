// Demo preflight, environment and scan runtime orchestration.
/// <reference types="node" />

import { spawn } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { PiProviderFileConfig } from "@codescan/core";
import { OSS_TOOLS, readConfigFile } from "@codescan/core";
import { AGW_BASE_URL_ENV, piProfileDir } from "@codescan/detectors";

import { runPreflight } from "../../apps/cli/src/preflight/preflight.js";
import { createUiPreflightDeps } from "../../apps/cli/src/ui/lifecycle/preflight.js";
import { type DemoMode, EXTERNAL_STREAMS_WARNING, planDemoRun } from "../core-agw/demo-config.js";
import { hashDemoPaths } from "../core-agw/demo-git.js";
import {
  DEMO_CLI_PATH,
  DEMO_DOMAIN_FILE,
  DEMO_ENV_FILE,
  DEMO_ROOT,
} from "../core-agw/demo-paths.js";
import { type DemoRunSummary, summarizeDemoRun } from "./demo-report.js";

const BASE_ENV_KEYS = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL"] as const;

/** The scan reads internal domain hints from NO_PROXY and no_proxy. The local
 * demo is a reproducible synthetic run, so it never inherits the developer's
 * list: its only domains are the demo's own file. The full demo runs on the
 * operator's own environment and keeps both spellings, as a plain scan does. */
const PROXY_DOMAIN_KEYS = ["NO_PROXY", "no_proxy"] as const;

const scanBaseEnv = (mode: DemoMode): NodeJS.ProcessEnv =>
  Object.fromEntries(
    [...BASE_ENV_KEYS, ...(mode === "full" ? PROXY_DOMAIN_KEYS : [])].flatMap((key) => {
      const value = process.env[key];
      return value === undefined ? [] : [[key, value]];
    }),
  );

export const loadDemoEnvironment = (): void => {
  try {
    process.loadEnvFile(DEMO_ENV_FILE);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
};

/** The `pi` section of the trusted config DEMO_CONFIG_PATH points at; empty
 * (preflight names every missing field) when there is no such file. */
const demoPiProvider = async (env: NodeJS.ProcessEnv): Promise<PiProviderFileConfig> => {
  const path = (env.DEMO_CONFIG_PATH ?? "").trim();
  if (path === "") return {};
  return (await readConfigFile(resolve(path)))?.piProvider ?? {};
};

export const preflightDemo = async (mode: DemoMode, env: NodeJS.ProcessEnv): Promise<void> => {
  const plan = planDemoRun(mode, env);
  await access(DEMO_CLI_PATH).catch(() => {
    throw new Error("Demo preflight failed: built code-scanner CLI is missing; run pnpm build");
  });
  const report = await runPreflight(
    {
      targetDir: DEMO_ROOT,
      configDir: DEMO_ROOT,
      streams: plan.streams,
      ossTools: OSS_TOOLS,
      customDetectors: [],
      internalDomainCount: 0,
      agwBaseUrl: env[AGW_BASE_URL_ENV],
      piProfileDir: piProfileDir(),
      ...(plan.streams.includes("pi") ? { piProvider: await demoPiProvider(env) } : {}),
    },
    createUiPreflightDeps(env),
  );
  if (report.issues.length > 0) throw new Error(report.issues.join("\n"));
};

/** The pi key sits in the variable `pi.apiKeyEnv` of the config the scan
 * gets — one name for the preflight and the scan. */
const piKeyEnv = async (configPath: string | undefined): Promise<NodeJS.ProcessEnv> => {
  if (configPath === undefined) return {};
  const name = (await readConfigFile(resolve(configPath)))?.piProvider?.apiKeyEnv;
  const value = name === undefined ? undefined : process.env[name];
  return name === undefined || value === undefined ? {} : { [name]: value };
};

const scanEnv = async (
  mode: DemoMode,
  historyPath: string,
  configPath: string | undefined,
): Promise<NodeJS.ProcessEnv> => ({
  ...scanBaseEnv(mode),
  ...planDemoRun(mode, process.env).credentialEnv,
  ...(mode === "full" ? await piKeyEnv(configPath) : {}),
  CODESCAN_HISTORY_PATH: historyPath,
});

const runCli = async (
  args: readonly string[],
  repoDir: string,
  env: NodeJS.ProcessEnv,
): Promise<void> =>
  new Promise<void>((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [DEMO_CLI_PATH, ...args], {
      cwd: repoDir,
      env,
      shell: false,
      stdio: "inherit",
    });
    child.once("error", rejectRun);
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolveRun();
        return;
      }
      const message =
        signal === null
          ? `code-scanner exited with code ${String(code ?? "unknown")}`
          : `code-scanner was terminated by ${signal}`;
      rejectRun(new Error(message));
    });
  });

interface ScanArgumentsInput {
  readonly mode: DemoMode;
  readonly repoDir: string;
  readonly reportDir: string;
  readonly configPath: string | undefined;
}

const scanArguments = ({
  mode,
  repoDir,
  reportDir,
  configPath,
}: ScanArgumentsInput): readonly string[] => {
  const plan = planDemoRun(mode, process.env);
  return [
    "scan",
    repoDir,
    "--streams",
    plan.streams.join(","),
    "--domains-file",
    DEMO_DOMAIN_FILE,
    "--out",
    reportDir,
    ...(configPath === undefined ? [] : ["--config", configPath]),
    "--no-fail",
  ];
};

const readJson = async (path: string): Promise<unknown> => {
  const text = await readFile(path, "utf8").catch((error: unknown) => {
    throw new Error(`demo: cannot read ${path}: ${String(error)}`);
  });
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`demo: ${path} is not valid JSON: ${String(error)}`, { cause: error });
  }
};

interface DemoScanInput {
  readonly mode: DemoMode;
  readonly repoDir: string;
  readonly reportDir: string;
  readonly historyPath: string;
  readonly gitSha: string;
  readonly paths: readonly string[];
  readonly requireOssHits: boolean;
  readonly requirePiCall: boolean;
  readonly configPath?: string;
}

const scanDemo = async (input: DemoScanInput): Promise<void> => {
  await runCli(
    scanArguments({
      mode: input.mode,
      repoDir: input.repoDir,
      reportDir: input.reportDir,
      configPath: input.configPath,
    }),
    input.repoDir,
    await scanEnv(input.mode, input.historyPath, input.configPath),
  );
};

export const executeDemoScan = async (input: DemoScanInput): Promise<DemoRunSummary> => {
  await scanDemo(input);
  const pathHashes = await hashDemoPaths(input.repoDir, input.paths);
  return summarizeDemoRun({
    mode: input.mode,
    gitSha: input.gitSha,
    expectedPaths: input.paths,
    contentGroupCount: new Set(Object.values(pathHashes)).size,
    pathHashes,
    requireOssHits: input.requireOssHits,
    requirePiCall: input.requirePiCall,
    summary: await readJson(join(input.reportDir, "summary.json")),
    findingsDocument: await readJson(join(input.reportDir, "findings.json")),
  });
};

export const warnDemoMode = (mode: DemoMode): void => {
  console.warn(
    mode === "local"
      ? "Demo mode: local OSS-only; no external streams will run."
      : EXTERNAL_STREAMS_WARNING,
  );
};
