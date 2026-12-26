// Keep the report in memory. Even redacted matches can contain unrelated credentials.
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const NOT_INSTALLED = 127;
const REPORT_LIMIT = 67_108_864; // 64 MiB

const [, , mode, ...args] = process.argv;
const historySource = mode === "--commits" ? "commits" : "full";
const source = import.meta.main ? "staged" : historySource;
const configArgs = (cwd: string, temp: string): string[] => {
  const name = ".gitleaks.toml";
  const indexed = spawnSync("/usr/bin/git", ["show", `:${name}`], { cwd });
  const path = join(temp, name);
  if (indexed.status === 0) {
    writeFileSync(path, indexed.stdout);
    return ["--config", path];
  }
  const local = join(cwd, name);
  return existsSync(local) ? ["--config", local] : [];
};

function scanEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    // Read attributes from the empty tree, keeping Git's binary content detection.
    GIT_ATTR_SOURCE: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
    GIT_CONFIG_PARAMETERS:
      `${process.env.GIT_CONFIG_PARAMETERS ?? ""} 'color.diff=false' 'core.attributesFile=/dev/null'`.trimStart(),
  };
  delete env.GITLEAKS_CONFIG;
  delete env.GITLEAKS_CONFIG_TOML;
  return env;
}

function scan(cwd: string, flags: readonly string[], temp: string) {
  return spawnSync(
    "/usr/bin/env",
    [
      "gitleaks",
      ...flags,
      ...configArgs(cwd, temp),
      "--no-banner",
      "--redact=100",
      "--report-format",
      "json",
      "--report-path",
      "-",
    ],
    {
      cwd,
      encoding: "utf8",
      maxBuffer: REPORT_LIMIT,
      stdio: ["inherit", "pipe", "pipe"],
      env: scanEnvironment(),
    },
  );
}

function location(item: unknown): string {
  if (!item || typeof item !== "object") throw new Error("Invalid finding");
  const fields = ["RuleID", "File", "StartLine", "Commit", "Fingerprint"];
  return fields
    .map((name) => {
      const value: unknown = Reflect.get(item, name);
      if (!value) return "";
      return `${name === "StartLine" ? "Line" : name}: ${JSON.stringify(value)}`;
    })
    .filter(Boolean)
    .join(" ");
}

function show(findings: readonly unknown[]): number {
  console.error(`${source}: leaks found: ${String(findings.length)} (REDACTED)`);
  for (const item of findings) console.error(location(item));
  return 1;
}

function fail(message: string): number {
  console.error(message);
  return 1;
}

function launchFailure(scan: SpawnSyncReturns<string>): number | undefined {
  const error: NodeJS.ErrnoException | undefined = scan.error;
  if (!error && scan.status !== null && scan.status !== NOT_INSTALLED) return undefined;
  if (scan.status === NOT_INSTALLED || error?.code === "ENOENT") {
    return fail("Gitleaks is not installed. See CONTRIBUTING.md for installation instructions.");
  }
  if (error?.code === "ENOBUFS") {
    return fail("Gitleaks report is too large (64 MiB limit). Stage fewer files and retry.");
  }
  const reason = error?.code ?? scan.signal ?? "unknown error";
  return fail(`Gitleaks failed (${reason}). Check .gitleaks.toml and retry.`);
}

function exitFailure(status: number): number {
  const reason = status === 0 ? "Invalid Gitleaks report" : "Gitleaks failed";
  return fail(`${reason} (exit ${String(status)}). Check .gitleaks.toml and retry.`);
}

function parseReport(status: number, output: string): number {
  try {
    const findings: unknown = JSON.parse(output);
    if (!Array.isArray(findings)) return exitFailure(status);
    if (findings.length > 0) return show(findings);
    return status === 0 ? 0 : exitFailure(status);
  } catch {
    return exitFailure(status);
  }
}

function report(scan: SpawnSyncReturns<string>): number {
  const failure = launchFailure(scan);
  if (failure !== undefined) return failure;
  if (scan.stderr.includes("stderr is not empty")) {
    return fail("Git scan failed: stderr is not empty. Check Git warnings and retry.");
  }
  return parseReport(scan.status ?? 1, scan.stdout);
}
export function runGitleaks(flags: readonly string[], cwd: string): number {
  const temp = mkdtempSync(join(tmpdir(), "scan-config-"));
  try {
    return report(scan(cwd, flags, temp));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
if (import.meta.main) process.exitCode = runGitleaks(args, process.cwd());
