// Preflight (spec cli-contract "Preflight", detector-custom "Boundaries"):
// every check runs BEFORE the scan and only for ENABLED streams — a
// disabled stream's missing tool/key must never fail the run. All
// failures are collected and reported together so the user fixes them in
// one pass; every message is actionable (what to install / which env var
// to export). The scan itself maps a non-empty `issues` list to exit 2.
//
// No file content or secret VALUES ever appear here: messages name env
// vars and detector ids, never their values; the internal-domain source
// reports a count only.

import type { CustomDetectorSpec, PiProviderFileConfig } from "@codescan/core";
import { missingPiProviderFields, OSS_TOOLS } from "@codescan/core";

import { safeOrigin } from "./loopback-url.js";
import { isForeignKeyEnv } from "./pi-key-env.js";
import { checkAgwBaseUrl } from "./preflight-agw-url.js";
import { gateBoundaryIssue } from "./preflight-gate.js";

/** Outcome of an executable probe. `not-found` means the executable is
 * absent from PATH (ENOENT); `failed` means it ran but errored — for
 * gitleaks/pi that fails the check, for a custom command detector it only
 * proves the binary exists. */
export type ExecProbe =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "not-found" | "failed";
      readonly detail: string;
    };

export interface HttpProbe {
  readonly ok: boolean;
  /** Connectivity/HTTP detail for the message — never a secret. */
  readonly detail?: string;
}

export interface PreflightDeps {
  /** Runs `cmd args` with a safe env allowlist and a timeout — in `cwd`
   * when given, else in the launch dir. git gets the target repo and a
   * custom command the config dir (operator-trusted, like the detector
   * process itself); gitleaks and pi keep the launch dir — a binary started
   * inside an untrusted repo could resolve a planted file through an empty
   * PATH entry (spec detector-custom). */
  readonly exec: (
    cmd: string,
    args: readonly string[],
    cwd?: string,
  ) => Promise<ExecProbe>;
  /** Process env (injected — tests never touch the real one). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Unauthenticated GET probe — resolves ok:false on connect/timeout. */
  readonly probeUrl: (url: string) => Promise<HttpProbe>;
  /** fs.existsSync equivalent (pi slim-profile files). */
  readonly exists: (path: string) => Promise<boolean>;
}

/** Input of the preflight checks; tests build it directly. */
export interface PreflightInput {
  /** Resolved scan target (the git repository root candidate). */
  readonly targetDir: string;
  /** Directory of the trusted `--config` file — cwd of the custom command
   * probe. */
  readonly configDir: string;
  /** Resolved enabled stream ids (first-party + custom). */
  readonly streams: readonly string[];
  /** OSS engines selected for the `oss` stream; omitted means both. */
  readonly ossTools?: readonly string[];
  /** Declared custom detectors; only ids in `streams` are checked. */
  readonly customDetectors: readonly CustomDetectorSpec[];
  /** Internal-domain set size — reported as a count, never values. */
  readonly internalDomainCount: number;
  /** Raw AGW_BASE_URL (undefined when unset); the health endpoint is
   * `${baseUrl}/health`. */
  readonly agwBaseUrl: string | undefined;
  /** Bundled pi slim-profile directory (piProfileDir()). */
  readonly piProfileDir: string;
  /** Classifier gate settings — its endpoint must keep the file text on a
   * trusted transport: loopback or https (spec pi-classifier-gate). */
  readonly piGateUrl?: string;
  /** Whether the trusted config pins the pi deployment; `false` with the
   * `pi` stream enabled means its results are never reused. */
  readonly piPinned?: boolean;
  /** The `pi` section of the trusted config: provider, key variable and
   * model (any subset — the check names what is missing). */
  readonly piProvider?: PiProviderFileConfig;
  /** The provider is checked when a scan starts (the stream catalog has no
   * config at hand): only the executable and the profile are checked. */
  readonly piProviderDeferred?: boolean;
}

interface PreflightReport {
  /** Actionable failures — printed to stderr, exit 2. */
  readonly issues: readonly string[];
  /** Informational lines — printed to stdout. */
  readonly notes: readonly string[];
  /** Next-step advice for the terminal only (never a dashboard reason) —
   * printed to stderr after the issues. */
  readonly hints: readonly string[];
}

const PROFILE_FILES = ["settings.json", "models.json"] as const;
const OSS_TOOL_SET: ReadonlySet<string> = new Set(OSS_TOOLS);

/** Another stream's credential must never be sent to the pi address. */
const foreignKeyIssue = (input: PreflightInput): string | undefined => {
  const name = input.piProvider?.apiKeyEnv;
  return name !== undefined && isForeignKeyEnv(name, input.customDetectors)
    ? `preflight: pi.apiKeyEnv "${name}" belongs to another stream, a custom detector or the scanner itself — name a variable that holds the pi key`
    : undefined;
};

const envIssue = (envVar: string, stream: string): string =>
  `preflight: stream "${stream}" requires ${envVar} — export ${envVar}=...`;

const execIssue = (detail: string, install: string): string =>
  `preflight: ${install} (${detail})`;

const gitleaksCheck = async (
  deps: PreflightDeps,
): Promise<readonly string[]> => {
  const version = await deps.exec("gitleaks", ["--version"]);
  if (!version.ok) {
    return [
      execIssue(
        version.detail,
        'stream "oss" needs gitleaks — install gitleaks (brew install gitleaks)',
      ),
    ];
  }
  const dirCommand = await deps.exec("gitleaks", ["dir", "--help"]);
  return dirCommand.ok
    ? []
    : [
        execIssue(
          dirCommand.detail,
          'stream "oss" needs a gitleaks version that supports gitleaks dir',
        ),
      ];
};

const ossCheck = async (
  input: PreflightInput,
  deps: PreflightDeps,
): Promise<readonly string[]> => {
  const tools = input.ossTools ?? OSS_TOOLS;
  if (tools.length === 0) {
    return [
      'preflight: stream "oss" requires at least one OSS tool (gitleaks or fio)',
    ];
  }
  const unknown = tools.find((tool) => !OSS_TOOL_SET.has(tool));
  if (unknown !== undefined) {
    return [
      `preflight: unknown OSS tool "${unknown}" — choose gitleaks or fio`,
    ];
  }
  if (!tools.includes("gitleaks")) {
    return [];
  }
  return gitleaksCheck(deps);
};

const piCheck = async (
  input: PreflightInput,
  deps: PreflightDeps,
): Promise<readonly string[]> => {
  const issues: string[] = [];
  const missing = missingPiProviderFields(input.piProvider);
  if (input.piProviderDeferred !== true && missing.length > 0) {
    // Nothing runs and nothing is probed until the configuration is whole.
    return [
      `preflight: stream "pi" needs the "pi" section of the trusted --config with providerId, apiKeyEnv and modelId — missing: ${missing.join(", ")}`,
    ];
  }
  const probe = await deps.exec("pi", ["--version"]);
  if (!probe.ok) {
    issues.push(
      execIssue(
        probe.detail,
        'stream "pi" needs the pi coding agent — install it with `npm install -g @earendil-works/pi-coding-agent` (details in ONBOARDING.md) and retry',
      ),
    );
  }
  const apiKeyEnv = input.piProvider?.apiKeyEnv;
  const foreign = foreignKeyIssue(input);
  if (foreign !== undefined) return [foreign];
  if (apiKeyEnv !== undefined && (deps.env[apiKeyEnv] ?? "").trim() === "") {
    issues.push(envIssue(apiKeyEnv, "pi"));
  }
  for (const file of PROFILE_FILES) {
    const path = `${input.piProfileDir}/${file}`;
    if (!(await deps.exists(path))) {
      issues.push(
        `preflight: pi slim profile is missing ${path} — the bundled profile must contain settings.json and models.json`,
      );
    }
  }
  return issues;
};

const agwCheck = async (
  input: PreflightInput,
  deps: PreflightDeps,
): Promise<readonly string[]> => {
  const issues: string[] = [];
  for (const envVar of ["AGW_API_KEY", "AGW_USER_ID"] as const) {
    if ((deps.env[envVar] ?? "").trim() === "") {
      issues.push(envIssue(envVar, "agw"));
    }
  }
  const url = checkAgwBaseUrl(input.agwBaseUrl);
  if (!url.ok) return [...issues, url.issue];
  const probe = await deps.probeUrl(url.healthUrl);
  if (!probe.ok) {
    issues.push(
      `preflight: AGW health check failed for stream "agw" (${probe.detail === undefined ? "unreachable" : safeOrigin(probe.detail)}) — check connectivity to the AGW endpoint`,
    );
  }
  return issues;
};

const LOCAL_HINT = "hint: to skip corporate services use --streams oss";

const corporateChecks = async (
  input: PreflightInput,
  deps: PreflightDeps,
): Promise<readonly string[]> => [
  ...(input.streams.includes("pi") ? await piCheck(input, deps) : []),
  ...(input.streams.includes("agw") ? await agwCheck(input, deps) : []),
];

const customEnvIssues = (
  spec: CustomDetectorSpec,
  env: PreflightDeps["env"],
): readonly string[] =>
  Object.values(spec.headersEnv ?? {})
    .filter((envVar) => (env[envVar] ?? "").trim() === "")
    .map(
      (envVar) =>
        `preflight: custom detector "${spec.id}" needs env ${envVar} (headersEnv) — export ${envVar}=...`,
    );

const customCheck = async (
  spec: CustomDetectorSpec,
  configDir: string,
  deps: PreflightDeps,
): Promise<readonly string[]> => {
  const issues = [...customEnvIssues(spec, deps.env)];
  if (spec.kind === "http") {
    const probe = await deps.probeUrl(spec.endpoint);
    return probe.ok
      ? issues
      : [
          ...issues,
          `preflight: custom detector "${spec.id}" endpoint unreachable — ${safeOrigin(spec.endpoint)}`,
        ];
  }
  const probe = await deps.exec(spec.command, ["--version"], configDir);
  return probe.ok || probe.reason !== "not-found"
    ? issues
    : [
        ...issues,
        `preflight: custom detector "${spec.id}" command "${spec.command}" not found in PATH — install it or fix customDetectors`,
      ];
};

const customChecks = async (
  input: PreflightInput,
  deps: PreflightDeps,
): Promise<readonly string[]> =>
  (
    await Promise.all(
      input.customDetectors
        .filter((spec) => input.streams.includes(spec.id))
        .map((spec) => customCheck(spec, input.configDir, deps)),
    )
  ).flat();

const PI_UNPINNED_NOTE =
  'pi results are not reused between runs: set "pi": {"modelRevision", "routeFingerprint"} (or "pinFromEndpoint": true) in the trusted --config to pin the deployment';

/**
 * Runs every preflight check for the enabled streams. Issues are
 * collected, not thrown — the caller prints them all and exits 2.
 */
export const runPreflight = async (
  input: PreflightInput,
  deps: PreflightDeps,
): Promise<PreflightReport> => {
  const issues: string[] = [];

  const git = await deps.exec(
    "git",
    ["-c", "core.fsmonitor=false", "rev-parse", "--is-inside-work-tree"],
    input.targetDir,
  );
  if (!git.ok) {
    issues.push(
      git.reason === "not-found"
        ? "preflight: git executable not found — install git"
        : `preflight: "${input.targetDir}" is not a readable git repository (git rev-parse failed: ${git.detail})`,
    );
  }

  if (input.streams.includes("oss"))
    issues.push(...(await ossCheck(input, deps)));
  const corporate = await corporateChecks(input, deps);
  issues.push(...corporate, ...(await customChecks(input, deps)));
  if (input.piGateUrl !== undefined) {
    const issue = gateBoundaryIssue(input.piGateUrl);
    if (issue !== undefined) issues.push(issue);
  }

  const notes = [
    `internal domains: ${input.internalDomainCount} (seed + --domains-file + NO_PROXY)`,
  ];
  if (input.piPinned === false && input.streams.includes("pi")) {
    notes.push(PI_UNPINNED_NOTE);
  }
  return {
    issues,
    notes,
    hints: corporate.length > 0 ? [LOCAL_HINT] : [],
  };
};
