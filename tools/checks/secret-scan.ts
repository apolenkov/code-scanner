// Blocking secret scan for the full local check set: the committed tree and
// the whole Git history. Branch pushes scan only new commits through the
// fast plan instead.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { findRoot, runGit } from "./git-context.ts";
import { exitFailure, launchFailure, REPORT_LIMIT } from "./secrets/staged-scan.ts";

const GITLEAKS_FLAGS = ["--no-banner", "--redact", "--exit-code", "1"] as const;
const TAR_BIN = "/usr/bin/tar";
const ENV_BIN = "/usr/bin/env";

const runGitleaks = (args: readonly string[], cwd: string): number => {
  const result = spawnSync(ENV_BIN, ["gitleaks", ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: REPORT_LIMIT,
    env: {
      ...process.env,
      GIT_CONFIG_PARAMETERS:
        `${process.env.GIT_CONFIG_PARAMETERS ?? ""} 'color.diff=false'`.trimStart(),
    },
  });
  const failure = launchFailure(result);
  if (failure !== undefined) return failure;
  return scanSummary(result.stdout + result.stderr, result.status ?? 1);
};

const scanSummary = (output: string, status: number): number => {
  if (output.includes("stderr is not empty")) {
    console.error("Git scan failed: stderr is not empty. Check Git warnings and retry.");
    return 1;
  }
  if (status === 0) return 0;
  const count = /leaks found:\s*(\d+)/u.exec(output)?.[1];
  if (count === undefined) return exitFailure(status);
  console.error(`Gitleaks: leaks found: ${count}`);
  return status;
};

const extractHead = (root: string, tempRoot: string): string | undefined => {
  const archive = join(tempRoot, "source.tar");
  const tree = join(tempRoot, "tree");
  mkdirSync(tree);
  const archived = runGit(root, ["archive", "--format=tar", `--output=${archive}`, "HEAD"]);
  if (!archived.ok) {
    console.error(`secret-scan: git archive failed: ${archived.stderr}`);
    return undefined;
  }
  const extracted = spawnSync(TAR_BIN, ["-xf", archive, "-C", tree], { stdio: "inherit" });
  if (extracted.status !== 0) {
    console.error("secret-scan: cannot extract the committed tree");
    return undefined;
  }
  return tree;
};

const scanTree = (root: string, tempRoot: string): number => {
  const tree = extractHead(root, tempRoot);
  if (tree === undefined) return 1;
  return runGitleaks(["dir", ".", ...GITLEAKS_FLAGS], tree);
};

const scanHistory = (root: string): number => {
  const shallow = runGit(root, ["rev-parse", "--is-shallow-repository"]).stdout === "true";
  if (shallow) {
    const fetched = runGit(root, ["fetch", "--unshallow", "--quiet"]);
    if (!fetched.ok) {
      console.error(`secret-scan: cannot unshallow the clone: ${fetched.stderr}`);
      return 1;
    }
  }
  return runGitleaks(["git", ".", ...GITLEAKS_FLAGS], root);
};

export const runFullSecretScan = (root: string): number => {
  const tempRoot = mkdtempSync(join(tmpdir(), "code-scanner-secrets-"));
  try {
    const treeStatus = scanTree(root, tempRoot);
    if (treeStatus !== 0) return treeStatus;
    return scanHistory(root);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = findRoot();
  const [, , mode, ...args] = process.argv;
  const code = mode === "--commits" ? runGitleaks(args, root) : runFullSecretScan(root);
  if (code !== 0) process.exit(code);
}
