// Keep the report in memory. Even redacted matches can contain unrelated credentials.
import { spawnSync, type SpawnSyncReturns } from "node:child_process";

const NOT_INSTALLED = 127;
export const REPORT_LIMIT = 67_108_864; // 64 MiB

const [, , source = "staged", ...args] = process.argv;
const scanIndex = () =>
  spawnSync(
    "/usr/bin/env",
    [
      "gitleaks",
      ...args,
      "--no-banner",
      "--redact=100",
      "--report-format",
      "json",
      "--report-path",
      "-",
    ],
    {
      encoding: "utf8",
      maxBuffer: REPORT_LIMIT,
      stdio: ["inherit", "pipe", "pipe"],
      env: {
        ...process.env,
        GIT_CONFIG_PARAMETERS:
          `${process.env.GIT_CONFIG_PARAMETERS ?? ""} 'color.diff=false'`.trimStart(),
      },
    },
  );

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

export function launchFailure(scan: SpawnSyncReturns<string>): number | undefined {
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

export function exitFailure(status: number): number {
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

function report(): number {
  const scan = scanIndex();
  const failure = launchFailure(scan);
  if (failure !== undefined) return failure;
  if (scan.stderr.includes("stderr is not empty")) {
    return fail("Git scan failed: stderr is not empty. Check git diff --staged for warnings.");
  }
  return parseReport(scan.status ?? 1, scan.stdout);
}
if (import.meta.main) process.exitCode = report();
