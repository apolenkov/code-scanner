// Per-stream verdicts for `GET /api/streams?check=1` (spec
// dashboard-history-preflight "live checks"). Only env var names and endpoint
// origins reach a reason — values, full URLs and paths outside
// piProfileDir stay out. Git issues are filtered: the start-time
// `target-not-git` gate owns them.

import type { OssTool, StreamCheckState } from "@codescan/core";
import {
  AGW_AUTH_REJECTED_REASON,
  AGW_NO_KEY_REASON,
  AGW_UNREACHABLE_REASON,
  PI_UNKNOWN_REASON,
} from "@codescan/core";
import { OSS_TOOLS } from "@codescan/core";
import { AGW_BASE_URL_ENV, piProfileDir, validateAgwBaseUrl } from "@codescan/detectors";

import type { PreflightDeps } from "../../preflight/preflight.js";
import { runPreflight } from "../../preflight/preflight.js";
import { withFixedProbeDetail } from "../lifecycle/preflight.js";
import type { AgwPing } from "./stream-live.js";

const CHECK_TIMEOUT_MS = 15_000;
export const COULD_NOT_CHECK =
  "could not check — tools status is unknown, selection stays available";

const stripPrefix = (issue: string): string =>
  issue.startsWith("preflight: ") ? issue.slice("preflight: ".length) : issue;

const isGitIssue = (issue: string): boolean =>
  issue.includes("git repository") || issue.includes("git executable");

const reasonOf = (issues: readonly string[]): string | undefined => {
  const kept = issues.filter((i) => !isGitIssue(i));
  if (kept.length === 0) return undefined;
  return kept.map(stripPrefix).join("; ");
};

interface CheckInput {
  readonly stream: string;
  readonly ossTools?: readonly OssTool[];
}

const inputFor = (
  check: CheckInput,
  env: PreflightDeps["env"],
): Parameters<typeof runPreflight>[0] => ({
  targetDir: process.cwd(),
  configDir: process.cwd(),
  streams: [check.stream],
  ...(check.ossTools === undefined ? {} : { ossTools: check.ossTools }),
  customDetectors: [],
  internalDomainCount: 0,
  agwBaseUrl: env[AGW_BASE_URL_ENV],
  piProfileDir: piProfileDir(),
  // The catalog has no config: the provider is checked when a scan starts.
  ...(check.stream === "pi" ? { piProviderDeferred: true } : {}),
});

const withTimeout = async <T>(
  work: Promise<T>,
  ms: number = CHECK_TIMEOUT_MS,
): Promise<T | null> => {
  const timeout = Promise.withResolvers<null>();
  const timer = setTimeout(() => {
    timeout.resolve(null);
  }, ms);
  timer.unref();
  const result = await Promise.race([work, timeout.promise]);
  clearTimeout(timer);
  return result;
};

const issuesFor = (check: CheckInput, deps: PreflightDeps): Promise<readonly string[] | null> =>
  withTimeout(
    runPreflight(inputFor(check, deps.env), withFixedProbeDetail(deps)).then(
      (report) => report.issues,
    ),
  );

export interface Verdict {
  readonly ok: boolean;
  readonly state: StreamCheckState;
  readonly reason?: string;
  readonly checkedAt: number;
}

const unavailable = (reason: string, at: number): Verdict => ({
  ok: false,
  state: "unavailable",
  reason,
  checkedAt: at,
});

const unknown = (reason: string, at: number): Verdict => ({
  ok: true,
  state: "unknown",
  reason,
  checkedAt: at,
});

export const okVerdict = (at: number, reason?: string): Verdict => ({
  ok: true,
  state: reason === undefined ? "ok" : "unknown",
  ...(reason === undefined ? {} : { reason }),
  checkedAt: at,
});

const verdictOf = (issues: readonly string[] | null, at: number): Verdict => {
  if (issues === null) return unknown(COULD_NOT_CHECK, at);
  const reason = reasonOf(issues);
  return reason === undefined ? { ok: true, state: "ok", checkedAt: at } : unavailable(reason, at);
};

const toolVerdict = (tool: OssTool, deps: PreflightDeps, at: number): Promise<Verdict> =>
  issuesFor({ stream: "oss", ossTools: [tool] }, deps).then((issues) => verdictOf(issues, at));

interface OssResult extends Verdict {
  readonly tools: Record<string, Verdict>;
}

export const checkedOss = async (deps: PreflightDeps, at: number): Promise<OssResult> => {
  const entries = await Promise.all(
    OSS_TOOLS.map(async (tool) => ({
      tool,
      verdict: await toolVerdict(tool, deps, at),
    })),
  );
  const tools = Object.fromEntries(entries.map(({ tool, verdict }) => [tool, verdict] as const));
  if (entries.some(({ verdict }) => verdict.state === "ok")) {
    return { ...okVerdict(at), tools };
  }
  if (entries.some(({ verdict }) => verdict.state === "unknown")) {
    return { ...unknown(COULD_NOT_CHECK, at), tools };
  }
  const reason = entries
    .map(({ verdict }) => verdict.reason)
    .filter((r): r is string => r !== undefined)
    .join("; ");
  return { ...unavailable(reason, at), tools };
};

/** Live AGW verdict: missing keys never touch the network; otherwise one
 * minimal authed ping decides auth (unavailable) vs ok vs unknown. */
const checkedAgw = async (env: NodeJS.ProcessEnv, ping: AgwPing, at: number): Promise<Verdict> => {
  if ((env.AGW_API_KEY ?? "").trim() === "" || (env.AGW_USER_ID ?? "").trim() === "") {
    return unavailable(AGW_NO_KEY_REASON, at);
  }
  if (validateAgwBaseUrl(env[AGW_BASE_URL_ENV]) === undefined) {
    return unavailable(`${AGW_BASE_URL_ENV} is not set or not a valid URL`, at);
  }
  const result = await withTimeout(ping());
  if (result === "ok") return { ok: true, state: "ok", checkedAt: at };
  if (result === "auth") return unavailable(AGW_AUTH_REJECTED_REASON, at);
  return unknown(AGW_UNREACHABLE_REASON, at);
};

/** Honest Pi verdict: local checks decide unavailable; a passed local
 * check reads as unknown — a live answer is confirmed only by a scan. */
const checkedPi = async (deps: PreflightDeps, at: number): Promise<Verdict> => {
  const issues = await issuesFor({ stream: "pi" }, deps);
  if (issues === null) return unknown(COULD_NOT_CHECK, at);
  const reason = reasonOf(issues);
  return reason === undefined ? unknown(PI_UNKNOWN_REASON, at) : unavailable(reason, at);
};

export interface CheckedStreamInput {
  readonly stream: string;
  readonly deps: PreflightDeps;
  readonly env: NodeJS.ProcessEnv;
  readonly ping: AgwPing;
  readonly at: number;
}

export const checkedStream = ({
  stream,
  deps,
  env,
  ping,
  at,
}: CheckedStreamInput): Promise<Verdict> => {
  if (stream === "oss") return checkedOss(deps, at);
  if (stream === "agw") return checkedAgw(env, ping, at);
  if (stream === "pi") return checkedPi(deps, at);
  return issuesFor({ stream }, deps).then((issues) => verdictOf(issues, at));
};
