import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { resolvePrivateIdentifiersLocation } from "../repository/private-identifiers/private-identifiers.ts";
import {
  findRoot,
  hasOriginMain,
  readChangedFiles,
  readWorktreeStatus,
  resolveCommit,
  runGit,
  scanRange,
} from "./git-context.ts";
import { decidePushRefs, parsePushRefs, type PushRef, type PushRefDecision } from "./push-refs.ts";
import { runSteps, type RunSummary } from "./runner.ts";
import { type PushPlan, selectPushPlan } from "./selection.ts";
import { type CheckStep, fullCheckSteps, pushCheckSteps, withPrivateIdentifiers } from "./steps.ts";
import { listPackages, type WorkspacePackage } from "./workspace.ts";

interface RepoContext {
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly originMainAvailable: boolean;
  readonly gitError?: string;
}

interface PlanResult {
  readonly plan: PushPlan;
  readonly changedCount: number;
}

export interface CheckPushDeps {
  readonly run: (steps: readonly CheckStep[]) => Promise<RunSummary>;
}

interface CliOptions {
  readonly fullRequested: boolean;
  readonly pushRefs: string;
  readonly remote: string;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const parseArgs = (args: readonly string[]): CliOptions => {
  const receiver = args.indexOf("--remote");
  const index = args.indexOf("--push-refs");
  return {
    fullRequested: args.includes("--full"),
    remote: receiver === -1 ? "" : (args.at(receiver + 1) ?? ""),
    pushRefs: index === -1 ? "" : (args.at(index + 1) ?? ""),
  };
};

const readRepoContext = (root: string): RepoContext => {
  const branch = runGit(root, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout;
  if (!hasOriginMain(root)) {
    return { branch, changedFiles: [], originMainAvailable: false };
  }
  const diff = readChangedFiles(root, "origin/main");
  if (!diff.ok) {
    return {
      branch,
      changedFiles: [],
      originMainAvailable: true,
      gitError: diff.error ?? "git diff failed",
    };
  }
  return {
    branch,
    changedFiles: diff.files,
    originMainAvailable: true,
  };
};

const preparePlan = (
  root: string,
  options: CliOptions,
  target: { readonly main: boolean; readonly refs: readonly PushRef[] },
): PlanResult => {
  if (options.fullRequested) {
    return { plan: { kind: "full", reason: "check:full requested" }, changedCount: 0 };
  }
  const context = readRepoContext(root);
  try {
    const packages: readonly WorkspacePackage[] = listPackages(root);
    const plan = selectPushPlan({
      scanRange: scanRange(root, target.refs, options.remote),
      changedFiles: context.changedFiles,
      // Deleted paths stay out of the linter's file list, so only existing files go in.
      existingChangedFiles: context.changedFiles.filter((path) => existsSync(join(root, path))),
      targetIsMain: target.main,
      originMainAvailable: context.originMainAvailable,
      ...(context.gitError === undefined ? {} : { gitError: context.gitError }),
      packages,
    });
    return { plan, changedCount: context.changedFiles.length };
  } catch (error) {
    return {
      plan: { kind: "full", reason: `fast selection failed: ${errorMessage(error)}` },
      changedCount: context.changedFiles.length,
    };
  }
};

const rejectPush = (message: string): number => {
  console.error(`check:push: ${message}`);
  return 1;
};

const shouldRequirePrivateIdentifiers = (): boolean =>
  existsSync(join(homedir(), ".config", "code-scanner"));

// Tests run under a throwaway HOME, so the default list location is resolved here, under the
// real one, and handed to the test step as an explicit path.
const privateIdentifiersPath = (): string | undefined => {
  const location = resolvePrivateIdentifiersLocation(process.env, homedir());
  return location.explicit || shouldRequirePrivateIdentifiers() ? location.path : undefined;
};

const comparisonFailure = (error: string, hiddenByFlags: boolean): string => {
  const advice = hiddenByFlags ? "" : "; fix Git access before pushing";
  return `cannot compare the working tree and index with HEAD: ${error}${advice}`;
};

const worktreeProblem = (root: string, commit: string): string | undefined => {
  const state = readWorktreeStatus(root, commit);
  if (!state.ok) return comparisonFailure(state.error, state.hiddenByFlags === true);
  const sections: string[] = [];
  if (state.staged.length > 0) sections.push(`staged: ${state.staged.join(", ")}`);
  if (state.unstaged.length > 0) sections.push(`unstaged: ${state.unstaged.join(", ")}`);
  if (state.untracked.length > 0) {
    sections.push(`untracked files: ${state.untracked.join(", ")}`);
  }
  if (sections.length === 0) return undefined;
  return (
    `working tree or index differs from HEAD (${sections.join("; ")}); ` +
    "commit or stash tracked changes and commit or remove untracked files before pushing"
  );
};

const logPlan = (pushPlan: PushPlan, changedCount: number, fullRequested: boolean): void => {
  if (pushPlan.kind === "full") {
    const scope = fullRequested ? "full checks" : "the push set of checks";
    console.log(`check:push: running ${scope} (${pushPlan.reason})`);
    return;
  }
  const direct = pushPlan.directPackages.join(", ") || "none";
  const dependent = pushPlan.dependentPackages.join(", ") || "none";
  console.log(
    `check:push: fast branch checks; changed files: ${String(changedCount)}; direct packages: ${direct}; dependent packages: ${dependent}`,
  );
};

const logSummary = (summary: RunSummary): number => {
  console.log(
    `check:push summary: passed=${String(summary.passed.length)} failed=${String(summary.failed.length)} skipped=${String(summary.skipped.length)}`,
  );
  if (summary.failed.length > 0) {
    console.error(`check:push failed steps: ${summary.failed.join(", ")}`);
    return 1;
  }
  return 0;
};

const rejectDirtyPush = (root: string, commit: string): number | undefined => {
  const problem = worktreeProblem(root, commit);
  return problem === undefined ? undefined : rejectPush(problem);
};

/** Files edited or a branch switched while the checks ran leave a result for other code. */
const rejectMovedPush = (root: string, headSha: string): number | undefined => {
  if (runGit(root, ["rev-parse", "HEAD"]).stdout !== headSha) {
    return rejectPush("HEAD changed while the checks were running; push again");
  }
  return rejectDirtyPush(root, headSha);
};

const targetIsMainFor = (
  root: string,
  refsProvided: boolean,
  decision: PushRefDecision,
): boolean => {
  if (refsProvided) return decision.targetIsMain;
  return runGit(root, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout === "main";
};

const stepsForPlan = (
  root: string,
  plan: PushPlan,
  fullRequested: boolean,
): readonly CheckStep[] => {
  const required = shouldRequirePrivateIdentifiers();
  const path = privateIdentifiersPath();
  if (plan.kind !== "full") return withPrivateIdentifiers(plan.steps, required, path);
  const full = fullCheckSteps(required, hasOriginMain(root), path);
  return fullRequested ? full : pushCheckSteps(full);
};

// Only the hook supplies an explicit empty value. A manual invocation still checks HEAD.
const HOOK_ARGUMENT_COUNT = 4;
const emptyHookInput = (args: readonly string[]): boolean =>
  (args.length === 2 || (args.length === HOOK_ARGUMENT_COUNT && args[2] === "--remote")) &&
  args[0] === "--push-refs" &&
  args[1] === "";

const noUpdates = (decision: PushRefDecision, args: readonly string[]): boolean =>
  decision.kind === "deletions-only" || emptyHookInput(args);

const logNoUpdates = (decision: PushRefDecision): void => {
  console.log(
    decision.kind === "deletions-only"
      ? "check:push: push contains only branch deletions; no checks required"
      : "check:push: no outgoing refs; no checks required",
  );
};

export const runPushChecks = async (
  root: string,
  args: readonly string[],
  deps: CheckPushDeps = { run: runSteps },
): Promise<number> => {
  const options = parseArgs(args);
  const parsedRefs = parsePushRefs(options.pushRefs);
  if (parsedRefs.error !== undefined) return rejectPush(parsedRefs.error);
  const headSha = runGit(root, ["rev-parse", "HEAD"]).stdout;
  const decision = decidePushRefs(parsedRefs.refs, headSha, (sha) => resolveCommit(root, sha));
  if (decision.kind === "reject") return rejectPush(decision.reason ?? "push rejected");
  if (noUpdates(decision, args)) {
    logNoUpdates(decision);
    return 0;
  }
  const dirty = rejectDirtyPush(root, headSha);
  if (dirty !== undefined) return dirty;
  const targetIsMain = targetIsMainFor(root, parsedRefs.refs.length > 0, decision);
  const { plan, changedCount } = preparePlan(root, options, {
    main: targetIsMain,
    refs: parsedRefs.refs,
  });
  logPlan(plan, changedCount, options.fullRequested);
  const steps = stepsForPlan(root, plan, options.fullRequested);
  const code = logSummary(await deps.run(steps));
  if (code !== 0) return code;
  return rejectMovedPush(root, headSha) ?? code;
};

// A new repository may have no index until its first update.
const skipEmptyPush = (args: readonly string[]): boolean => {
  const parsed = parsePushRefs(parseArgs(args).pushRefs);
  if (parsed.error !== undefined || parsed.refs.some((ref) => !/^0+$/u.test(ref.localSha)))
    return false;
  const decision = decidePushRefs(parsed.refs, "", () => undefined);
  if (!noUpdates(decision, args)) return false;
  logNoUpdates(decision);
  return true;
};

const main = async (): Promise<number> => {
  if (skipEmptyPush(process.argv.slice(2))) return 0;
  let root: string;
  try {
    root = findRoot();
    process.chdir(root);
  } catch (error) {
    return rejectPush(errorMessage(error));
  }
  // Validate the inherited context before clearing Git's local paths for child repositories.
  const local = runGit(root, ["rev-parse", "--local-env-vars"]);
  if (!local.ok) return rejectPush("cannot isolate child Git repositories");
  for (const name of local.stdout.split("\n")) Reflect.deleteProperty(process.env, name);
  // Child checks must see the same original objects as the outgoing tree comparison.
  process.env.GIT_NO_REPLACE_OBJECTS = "1";
  return runPushChecks(root, process.argv.slice(2));
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
