// Command-line entry point for the full and local demo runs.
/// <reference types="node" />

import { writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { type DemoMode, parseDemoMode } from "./core-agw/demo-config.js";
import {
  createAfterDemoCommit,
  createBeforeDemoCommit,
  listDemoFixturePaths,
} from "./core-agw/demo-git.js";
import { DEMO_EXPECTED_FILE_COUNT, DEMO_WORK_ROOT } from "./core-agw/demo-paths.js";
import { assertStableDemoModels, type DemoRunSummary } from "./demo-report/demo-report.js";
import { createDemoRunDir } from "./demo-report/demo-run-dir.js";
import {
  executeDemoScan,
  loadDemoEnvironment,
  preflightDemo,
  warnDemoMode,
} from "./demo-report/demo-runtime.js";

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
      `demo fixture expected ${String(DEMO_EXPECTED_FILE_COUNT)} paths, found ${String(paths.length)}`,
    );
  }
  return paths;
};

interface DemoRunInput {
  readonly workspace: DemoWorkspace;
  readonly mode: DemoMode;
  readonly paths: readonly string[];
  readonly configPath: string | undefined;
}

interface SingleScanInput extends DemoRunInput {
  readonly gitSha: string;
  readonly reportDir: string;
  readonly ossHits: boolean;
  readonly piCall: boolean;
}

const runSingleScan = async (input: SingleScanInput): Promise<DemoRunSummary> =>
  executeDemoScan({
    mode: input.mode,
    repoDir: input.workspace.repoDir,
    reportDir: input.reportDir,
    historyPath: input.workspace.historyPath,
    gitSha: input.gitSha,
    paths: input.paths,
    requireOssHits: input.ossHits,
    requirePiCall: input.piCall,
    ...(input.configPath === undefined ? {} : { configPath: input.configPath }),
  });

const runBeforeAndAfter = async (
  input: DemoRunInput,
): Promise<{
  readonly beforeSha: string;
  readonly afterSha: string;
  readonly before: DemoRunSummary;
  readonly after: DemoRunSummary;
}> => {
  const beforeSha = await createBeforeDemoCommit(input.workspace.repoDir, input.paths);
  const before = await runSingleScan({
    ...input,
    gitSha: beforeSha,
    reportDir: input.workspace.beforeDir,
    ossHits: true,
    piCall: input.mode !== "local",
  });
  const afterSha = await createAfterDemoCommit(input.workspace.repoDir, input.paths);
  if (beforeSha === afterSha) {
    throw new Error("demo before/after commits must have different Git SHAs");
  }
  const after = await runSingleScan({
    ...input,
    gitSha: afterSha,
    reportDir: input.workspace.afterDir,
    ossHits: false,
    piCall: false,
  });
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
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
};

const piTokenTotals = (
  before: DemoRunSummary,
  after: DemoRunSummary,
): { input: number; output: number } => {
  const beforeTokens = recordValue(before.usage, "piTokens");
  const afterTokens = recordValue(after.usage, "piTokens");
  return {
    input: numericValue(beforeTokens, "input") + numericValue(afterTokens, "input"),
    output: numericValue(beforeTokens, "output") + numericValue(afterTokens, "output"),
  };
};

interface ComparisonInput {
  readonly workspace: DemoWorkspace;
  readonly mode: DemoMode;
  readonly beforeSha: string;
  readonly afterSha: string;
  readonly before: DemoRunSummary;
  readonly after: DemoRunSummary;
}

const comparisonFor = ({
  workspace,
  mode,
  beforeSha,
  afterSha,
  before,
  after,
}: ComparisonInput) => {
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
      attempts: numericValue(before.usage, "piAttempts") + numericValue(after.usage, "piAttempts"),
      tokens: piTokenTotals(before, after),
    },
    reports: { before: "before/index.html", after: "after/index.html" },
    gitShas: { before: beforeSha, after: afterSha },
  };
};

const writeComparison = async (workspace: DemoWorkspace, comparison: unknown): Promise<void> => {
  await writeFile(
    join(workspace.runDir, "comparison.json"),
    `${JSON.stringify(comparison, null, 2)}\n`,
    { mode: PRIVATE_FILE_MODE },
  );
};

interface CompletionLogInput extends ComparisonInput {
  readonly totalPiUsage: {
    readonly calls: number;
    readonly attempts: number;
    readonly tokens: { readonly input: number; readonly output: number };
  };
}

const logCompletion = ({
  workspace,
  mode,
  beforeSha,
  afterSha,
  before,
  after,
  totalPiUsage,
}: CompletionLogInput): void => {
  const beforeFindings = String(numericValue(before.counts, "findings"));
  const afterFindings = String(numericValue(after.counts, "findings"));
  console.log(`\nDemo run ${workspace.runId} complete (${mode}).`);
  console.log(`Before ${beforeSha}: ${beforeFindings} findings.`);
  console.log(`After  ${afterSha}: ${afterFindings} findings.`);
  console.log(
    `Pi usage: ${String(totalPiUsage.calls)} calls (${String(totalPiUsage.attempts)} attempts), ${String(totalPiUsage.tokens.input)} input + ${String(totalPiUsage.tokens.output)} output tokens.`,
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

const prepareRun = async (
  mode: DemoMode,
): Promise<{ readonly workspace: DemoWorkspace; readonly paths: readonly string[] }> => {
  const runDir = await createDemoRunDir(DEMO_WORK_ROOT, () => preflightDemo(mode, process.env));
  const workspace = workspaceFor(runDir);
  const paths = await fixturePaths();
  warnDemoMode(mode);
  return { workspace, paths };
};

export const main = async (modeArgument: string | undefined = process.argv[2]): Promise<void> => {
  loadDemoEnvironment();
  const mode = parseDemoMode(modeArgument);
  const { workspace, paths } = await prepareRun(mode);
  const result = await runBeforeAndAfter({
    workspace,
    mode,
    paths,
    configPath: mode === "full" ? demoConfigPath(process.env) : undefined,
  });
  const comparison = comparisonFor({
    workspace,
    mode,
    beforeSha: result.beforeSha,
    afterSha: result.afterSha,
    before: result.before,
    after: result.after,
  });
  await writeComparison(workspace, comparison);
  logCompletion({
    workspace,
    mode,
    beforeSha: result.beforeSha,
    afterSha: result.afterSha,
    before: result.before,
    after: result.after,
    totalPiUsage: comparison.totalPiUsage,
  });
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
