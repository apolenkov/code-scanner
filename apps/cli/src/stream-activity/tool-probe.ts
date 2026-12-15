// Shared preflight probes: a shell-free child-process probe and a single-shot
// HTTP GET probe. Retry policy stays with the caller.

import { execFile } from "node:child_process";

import type { ExecProbe, HttpProbe } from "../preflight/preflight.js";

/** Detail of a probe that never produced a result of its own. */
export const PROBE_FAILED_DETAIL = "probe failed";

/** Longest probe diagnostic kept for the terminal: a noisy tool must not
 * flood a message. */
const MAX_DETAIL_CHARS = 300;

/** First 5xx status: a reachable but broken endpoint. */
const HTTP_SERVER_ERROR = 500;

const EXEC_PROBE_TIMEOUT_MS = 10_000;
const HTTP_PROBE_TIMEOUT_MS = 5000;

interface RunExecProbeInput {
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
  readonly cmd: string;
  readonly args: readonly string[];
  readonly cwd: string | undefined;
}

/** `cmd args` probe with a PATH-only env and a timeout — never a shell.
 * A probe never throws: even a synchronously invalid command (a NUL byte in
 * an operator-provided string) becomes a failed probe, so the preflight
 * reports it instead of crashing. */
export const execProbe =
  (env: NodeJS.ProcessEnv, timeoutMs = EXEC_PROBE_TIMEOUT_MS) =>
  (cmd: string, args: readonly string[], cwd?: string): Promise<ExecProbe> =>
    // Promise.resolve().then keeps a synchronous throw inside the probe a
    // rejection: even an invalid command string fails the probe instead of
    // crashing the preflight.
    Promise.resolve()
      .then(() => runExecProbe({ env, timeoutMs, cmd, args, cwd }))
      .catch(() => ({
        ok: false,
        reason: "failed" as const,
        detail: PROBE_FAILED_DETAIL,
      }));

const runExecProbe = ({ env, timeoutMs, cmd, args, cwd }: RunExecProbeInput): Promise<ExecProbe> =>
  new Promise<ExecProbe>((resolveProbe) => {
    execFile(
      cmd,
      [...args],
      {
        cwd,
        shell: false,
        timeout: timeoutMs,
        // A probe that ignores SIGTERM must not outlive its deadline.
        killSignal: "SIGKILL",
        env: { PATH: env.PATH ?? "" },
      },
      (error, _stdout, stderr) => {
        if (error === null) {
          resolveProbe({ ok: true });
          return;
        }
        const enoent = (error as NodeJS.ErrnoException).code === "ENOENT";
        resolveProbe({
          ok: false,
          reason: enoent ? "not-found" : "failed",
          detail: ((enoent ? `${cmd} not found` : stderr.trim()) || error.message).slice(
            0,
            MAX_DETAIL_CHARS,
          ),
        });
      },
    );
  });

/** One GET without redirects; failures carry only a stable scanner diagnostic. */
export const httpProbeOnce = (url: string, timeoutMs = HTTP_PROBE_TIMEOUT_MS): Promise<HttpProbe> =>
  Promise.resolve()
    .then(() => runHttpProbe(url, timeoutMs))
    .catch(() => ({ ok: false, detail: PROBE_FAILED_DETAIL }));

const runHttpProbe = (url: string, timeoutMs: number): Promise<HttpProbe> =>
  fetch(url, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  }).then(
    // A reachable endpoint that answers 5xx is not healthy: the preflight
    // must fail instead of reporting the stream as ready.
    (response) =>
      response.status >= HTTP_SERVER_ERROR
        ? {
            ok: false,
            reason: "failed" as const,
            detail: `HTTP ${String(response.status)}`,
          }
        : { ok: true, detail: `HTTP ${String(response.status)}` },
    () => ({ ok: false, detail: "http-probe-failed" }),
  );
