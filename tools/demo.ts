/// <reference types="node" />

import { writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parseDemoMode } from "./demo-config.js";
import {
  createAfterDemoCommit,
  createBeforeDemoCommit,
  listDemoFixturePaths,
} from "./demo-git.js";
import { DEMO_EXPECTED_FILE_COUNT, DEMO_WORK_ROOT } from "./demo-paths.js";
import { assertStableDemoModels, type DemoRunSummary } from "./demo-report.js";
import { createDemoRunDir } from "./demo-run-dir.js";
import {
  executeDemoScan,
  loadDemoEnvironment,
  preflightDemo,
  warnDemoMode,
} from "./demo-runtime.js";

const PRIVATE_FILE_MODE = 0o600;

interface DemoWorkspace {
  readonly runDir: string;
  readonly runId: string;
  readonly repoDir: string;
  readonly beforeDir: string;
  readonly afterDir: string;
  readonly historyPath: string;
}

const workspaceFor = (runDir: string): DemoWorkspace => ({
  runDir,
  runId: basename(runDir),
  repoDir: join(runDir, "repo"),
  beforeDir: join(runDir, "before"),
  afterDir: join(runDir, "after"),
  historyPath: join(runDir, "history.db"),
});

const fixturePaths = async (): Promise<readonly string[]> => {
  const paths = await listDemoFixturePaths();
  if (paths.length !== DEMO_EXPECTED_FILE_COUNT) {
    throw new Error(
      `demo fixture expected ${DEMO_EXPECTED_FILE_COUNT} paths, found ${paths.length}`,
    );
  }
  return paths;
};

const runSingleScan = async (
  workspace: DemoWorkspace,
  mode: ReturnType<typeof parseDemoMode>,
  paths: readonly string[],
  configPath: string | undefined,
  gitSha: string,
  reportDir: string,
  ossHits: boolean,
  piCall: boolean,
): Promise<DemoRunSummary> =>
  executeDemoScan({
    mode,
    repoDir: workspace.repoDir,
    reportDir,
    historyPath: workspace.historyPath,
    gitSha,
    paths,
    requireOssHits: ossHits,
    requirePiCall: piCall,
    ...(configPath === undefined ? {} : { configPath }),
  });

const runBeforeAndAfter = async (
  workspace: DemoWorkspace,
  mode: ReturnType<typeof parseDemoMode>,
  paths: readonly string[],
  configPath: string | undefined,
): Promise<{
  readonly beforeSha: string;
  readonly afterSha: string;
  readonly before: DemoRunSummary;
  readonly after: DemoRunSummary;
}> => {
  const beforeSha = await createBeforeDemoCommit(workspace.repoDir, paths);
  const before = await runSingleScan(
    workspace,
    mode,
    paths,
    configPath,
    beforeSha,
    workspace.beforeDir,
    true,
    mode !== "local",
  );
  const afterSha = await createAfterDemoCommit(workspace.repoDir, paths);
  if (beforeSha === afterSha) {
    throw new Error("demo before/after commits must have different Git SHAs");
  }
  const after = await runSingleScan(
    workspace,
    mode,
    paths,
    configPath,
    afterSha,
    workspace.afterDir,
    false,
    false,
  );
  assertStableDemoModels(before, after);
  return { beforeSha, afterSha, before, after };
};

const numericValue = (record: Record<string, unknown>, key: string): number => {
  const value = record[key];
  // A missing or mistyped counter is a report-contract violation, not zero:
  // silently coercing it would hide a broken summary behind plausible maths.
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`report field ${key} is not a finite number`);
  }
  return value;
};

const recordValue = (record: Record<string, unknown>, key: string) => {
  const value = record[key];
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
};

const piTokenTotals = (
  before: DemoRunSummary,
  after: DemoRunSummary,
): { input: number; output: number } => {
  const beforeTokens = recordValue(before.usage, "piTokens");
  const afterTokens = recordValue(after.usage, "piTokens");
  return {
    input:
      numericValue(beforeTokens, "input") + numericValue(afterTokens, "input"),
    output:
      numericValue(beforeTokens, "output") +
      numericValue(afterTokens, "output"),
  };
};

const comparisonFor = (
  workspace: DemoWorkspace,
  mode: ReturnType<typeof parseDemoMode>,
  beforeSha: string,
  afterSha: string,
  before: DemoRunSummary,
  after: DemoRunSummary,
) => {
  const beforeCalls = numericValue(before.usage, "piCalls");
  const afterCalls = numericValue(after.usage, "piCalls");
  return {
    schemaVersion: 1,
    runId: workspace.runId,
    mode,
    target: workspace.repoDir,
    runs: { before, after },
    totalPiUsage: {
      calls: beforeCalls + afterCalls,
      attempts:
        numericValue(before.usage, "piAttempts") +
        numericValue(after.usage, "piAttempts"),
      tokens: piTokenTotals(before, after),
    },
    reports: { before: "before/index.html", after: "after/index.html" },
    gitShas: { before: beforeSha, after: afterSha },
  };
};

const writeComparison = async (
  workspace: DemoWorkspace,
  comparison: unknown,
): Promise<void> => {
  await writeFile(
    join(workspace.runDir, "comparison.json"),
    `${JSON.stringify(comparison, null, 2)}\n`,
    { mode: PRIVATE_FILE_MODE },
  );
};

const logCompletion = (
  workspace: DemoWorkspace,
  mode: ReturnType<typeof parseDemoMode>,
  beforeSha: string,
  afterSha: string,
  before: DemoRunSummary,
  after: DemoRunSummary,
  totalPiUsage: {
    calls: number;
    attempts: number;
    tokens: { input: number; output: number };
  },
): void => {
  console.log(`\nDemo run ${workspace.runId} complete (${mode}).`);
  console.log(
    `Before ${beforeSha}: ${numericValue(before.counts, "findings")} findings.`,
  );
  console.log(
    `After  ${afterSha}: ${numericValue(after.counts, "findings")} findings.`,
  );
  console.log(
    `Pi usage: ${totalPiUsage.calls} calls (${totalPiUsage.attempts} attempts), ${totalPiUsage.tokens.input} input + ${totalPiUsage.tokens.output} output tokens.`,
  );
  console.log(`Comparison: ${join(workspace.runDir, "comparison.json")}`);
  console.log(
    `Reports: ${join(workspace.beforeDir, "index.html")} and ${join(workspace.afterDir, "index.html")}`,
  );
};

/** The scan runs in a temporary directory: hand it an absolute path. */
const demoConfigPath = (env: NodeJS.ProcessEnv): string | undefined => {
  const path = (env.DEMO_CONFIG_PATH ?? "").trim();
  return path === "" ? undefined : resolve(path);
};

export const main = async (
  modeArgument: string | undefined = process.argv[2],
): Promise<void> => {
  loadDemoEnvironment();
  const mode = parseDemoMode(modeArgument);
  const runDir = await createDemoRunDir(DEMO_WORK_ROOT, () =>
    preflightDemo(mode, process.env),
  );
  const workspace = workspaceFor(runDir);
  const paths = await fixturePaths();
  warnDemoMode(mode);
  const result = await runBeforeAndAfter(
    workspace,
    mode,
    paths,
    mode === "full" ? demoConfigPath(process.env) : undefined,
  );
  const comparison = comparisonFor(
    workspace,
    mode,
    result.beforeSha,
    result.afterSha,
    result.before,
    result.after,
  );
  await writeComparison(workspace, comparison);
  logCompletion(
    workspace,
    mode,
    result.beforeSha,
    result.afterSha,
    result.before,
    result.after,
    comparison.totalPiUsage,
  );
};

if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
