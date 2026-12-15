// Preflight wiring for `code-scanner ui` (streams.ts sibling): injectable
// probe deps (exec/url/exists) and the shared availability check used by the
// authenticated scan-start and add-stream paths.

import { access, stat } from "node:fs/promises";

import type { OssTool } from "@codescan/core";
import { AGW_BASE_URL_ENV, piProfileDir } from "@codescan/detectors";

import type { ExecProbe, PreflightDeps, PreflightInput } from "../../preflight/preflight.js";
import { runPreflight } from "../../preflight/preflight.js";
import type { ResolvedInput } from "../../scan-command/scan-input.js";
import { createStateCell, type StateCell } from "../../scan-command/state-cell.js";
import { stripTerminalControl } from "../../stream-activity/terminal-safe.js";
import { execProbe, httpProbeOnce, PROBE_FAILED_DETAIL } from "../../stream-activity/tool-probe.js";
import { UiApiError } from "../add-stream/api.js";

const PRECHECK_FAILURE = "required scan prerequisites are not available";
const PREFLIGHT_FAILED = "preflight-failed";

const TARGET_FIELD = "targetDir";

const targetError = (reason: string, message: string): UiApiError =>
  new UiApiError(PREFLIGHT_FAILED, message, { reason, field: TARGET_FIELD });

/** Cheap checks that name the user's mistake before any scan machinery runs. */
export const assertScanTarget = async (targetDir: string): Promise<void> => {
  const info = await stat(targetDir).catch((error: unknown) => {
    const code = (error as NodeJS.ErrnoException).code;
    // Only a missing path is "missing": a permissions or I/O failure must
    // not be reported as the user's typo.
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw targetError("target-unreadable", `cannot inspect ${targetDir}: ${code ?? String(error)}`);
  });
  if (info === undefined) {
    throw targetError("target-missing", "the target directory does not exist — check the path");
  }
  if (!info.isDirectory()) {
    throw targetError(
      "target-not-directory",
      "the target path is not a directory — enter the repository folder",
    );
  }
};

const probeUrl: PreflightDeps["probeUrl"] = httpProbeOnce;

const exists: PreflightDeps["exists"] = (path) =>
  access(path).then(
    () => true,
    () => false,
  );

export const createUiPreflightDeps = (
  env: NodeJS.ProcessEnv,
  overrides: Partial<Omit<PreflightDeps, "env">> = {},
): PreflightDeps => ({
  exec: overrides.exec ?? execProbe(env),
  env,
  probeUrl: overrides.probeUrl ?? probeUrl,
  exists: overrides.exists ?? exists,
});

/** A probe that ran and failed carries tool stderr; `not-found` details are
 * scanner-built and safe. */
const hasRawDetail = (probe: ExecProbe): probe is ExecProbe & { ok: false } =>
  !probe.ok && probe.reason !== "not-found";

/** Dashboard messages reach the API: a probe that ran and failed keeps only
 * a fixed phrase, never the tool's raw stderr (spec dashboard-history-preflight,
 * live checks). */
export const withFixedProbeDetail = (deps: PreflightDeps): PreflightDeps => ({
  ...deps,
  exec: async (cmd, args, cwd) => {
    const probe = await deps.exec(cmd, args, cwd);
    return hasRawDetail(probe) ? { ...probe, detail: PROBE_FAILED_DETAIL } : probe;
  },
});

const warnIssues = (
  warn: ((line: string) => void) | undefined,
  issues: readonly string[],
): void => {
  issues.forEach((issue) => warn?.(stripTerminalControl(issue)));
};

/** The operator's terminal keeps the raw diagnostics; the issues returned to
 * the API get the fixed phrase in place of every raw probe detail. */
const scrubForApi = (issues: readonly string[], rawDetails: readonly string[]): string[] =>
  issues.map((issue) =>
    rawDetails.reduce(
      (text, raw) => (raw === "" ? text : text.replaceAll(raw, PROBE_FAILED_DETAIL)),
      issue,
    ),
  );

/** Collects the raw detail of every failed probe so the API copy of the
 * issues can be scrubbed without hiding it from the terminal. */
const recordRawDetails = (deps: PreflightDeps, sink: StateCell<string[]>): PreflightDeps => ({
  ...deps,
  exec: async (cmd, args, cwd) => {
    const probe = await deps.exec(cmd, args, cwd);
    if (hasRawDetail(probe)) sink.set([...sink.get(), probe.detail]);
    return probe;
  },
});

const failPreflight = (issues: readonly string[]): never => {
  throw new UiApiError(PREFLIGHT_FAILED, PRECHECK_FAILURE, {
    reason: PREFLIGHT_FAILED,
    issues: [...issues],
  });
};

interface UiPreflightOptions {
  readonly targetDir: string;
  readonly streams: readonly string[];
  readonly ossTools?: readonly OssTool[];
  readonly warn?: (line: string) => void;
}

const preflightInputFor = (
  input: ResolvedInput,
  options: UiPreflightOptions,
  env: PreflightDeps["env"],
): PreflightInput => ({
  targetDir: options.targetDir,
  configDir: input.configDir,
  streams: options.streams,
  ...(options.ossTools === undefined ? {} : { ossTools: options.ossTools }),
  customDetectors: input.customSpecs,
  internalDomainCount: input.internalDomains.length,
  agwBaseUrl: env[AGW_BASE_URL_ENV],
  piProfileDir: piProfileDir(),
  ...(input.config.piProvider === undefined ? {} : { piProvider: input.config.piProvider }),
});

export const checkUiPreflight = async (
  input: ResolvedInput,
  deps: PreflightDeps,
  options: UiPreflightOptions,
): Promise<void> => {
  const rawDetails = createStateCell<string[]>([]);
  const report = await runPreflight(
    preflightInputFor(input, options, deps.env),
    recordRawDetails(deps, rawDetails),
  );
  if (report.issues.some((issue) => issue.includes("git repository"))) {
    warnIssues(options.warn, report.issues);
    throw targetError(
      "target-not-git",
      "the target directory is not a git repository — pick the repository root",
    );
  }
  if (report.issues.length > 0) {
    warnIssues(options.warn, report.issues);
    failPreflight(scrubForApi(report.issues, rawDetails.get()));
  }
};
