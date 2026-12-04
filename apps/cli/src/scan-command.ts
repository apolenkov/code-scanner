// Scan command (spec cli-contract): runs preflight, wires detectors +
// deps, executes runScan, writes the report, maps the outcome to an exit
// code. Config resolution lives in scan-input.ts; the resolved-scan
// lifecycle (workspace, sinks, executeScan) lives in scan-execute.ts.
// Logs never carry file content or secrets.

import { access } from "node:fs/promises";

import {
  AGW_BASE_URL_ENV,
  piProfileDir,
  removeLiveTempDirsSync,
} from "@codescan/detectors";
import { defaultHistoryPath } from "@codescan/history";

import type { ScanArgs } from "./args.js";
import { centralFailureMessage } from "./central-failure.js";
import type { CentralRun } from "./central-history.js";
import { openCentralRun } from "./central-history.js";
import {
  EXIT_CLEAN,
  EXIT_ERROR,
  EXIT_SIGNAL_FORCED,
  STOP_SIGNAL_EXIT,
  STOP_SIGNALS,
  stopState,
} from "./exit-codes.js";
import { EXTERNAL_DISABLED_LINE, hasExternalCheck } from "./external-checks.js";
import type { Io } from "./io.js";
import { piPinSourceNote, resolveEndpointPin } from "./pi-endpoint-resolve.js";
import {
  fullScanDir,
  readFullScanMark,
  staleFullScanNote,
} from "./pi-full-scan-mark.js";
import type { HttpProbe } from "./preflight.js";
import { runPreflight } from "./preflight.js";
import { piPreflightFields } from "./preflight-pi.js";
import { warnEnabledEgress } from "./run-report.js";
import type { BaselineOptions } from "./scan-baseline.js";
import { prepareBaseline, warnBaselineInsideTree } from "./scan-baseline.js";
import { runPreparedScan } from "./scan-execute.js";
import type { ResolvedInput } from "./scan-input.js";
import { resolveInput } from "./scan-input.js";
import { execProbe, httpProbeOnce } from "./tool-probe.js";

const PROBE_ATTEMPTS = 3;
const PROBE_RETRY_MS = 1500;

const probeDelay = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, PROBE_RETRY_MS));

/** Health probes flap with the network — a single dropped probe must not
 * fail preflight, so the GET repeats within a small fixed budget. */
const httpProbe = async (
  url: string,
  attemptsLeft = PROBE_ATTEMPTS,
): Promise<HttpProbe> => {
  const probe = await httpProbeOnce(url);
  if (probe.ok || attemptsLeft === 1) {
    return probe;
  }
  await probeDelay();
  return httpProbe(url, attemptsLeft - 1);
};

const existsProbe = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    (error: unknown) => {
      const code = (error as NodeJS.ErrnoException).code;
      // Only "there is nothing at this path" is false: a permissions or I/O
      // failure would otherwise read as a missing tool.
      if (code === "ENOENT" || code === "ENOTDIR") return false;
      throw new Error(`cannot check ${path}: ${code ?? String(error)}`, {
        cause: error,
      });
    },
  );

/** Insurance line for endpoint pins (ADR 0023): the cache may still serve
 * verdicts from a deployment nobody re-checked. */
const printStaleFullScan = async (
  input: ResolvedInput,
  io: Io,
): Promise<void> => {
  if (input.piPinSource !== "endpoint") return;
  const stale = staleFullScanNote(
    Date.now(),
    await readFullScanMark(fullScanDir(io.env)),
  );
  if (stale !== undefined) io.out(`${stale}\n`);
};

const printPreflight = async (
  input: ResolvedInput,
  io: Io,
): Promise<number> => {
  const preflight = await runPreflight(
    {
      targetDir: input.targetDir,
      configDir: input.configDir,
      streams: input.config.streams,
      customDetectors: input.customSpecs,
      internalDomainCount: input.internalDomains.length,
      agwBaseUrl: io.env[AGW_BASE_URL_ENV],
      piProfileDir: piProfileDir(),
      ...piPreflightFields(input.config),
      ...(input.config.piGate === undefined
        ? {}
        : { piGateUrl: input.config.piGate.url }),
    },
    {
      exec: execProbe(io.env),
      env: io.env,
      probeUrl: httpProbe,
      exists: existsProbe,
    },
  );
  for (const note of preflight.notes) {
    io.out(`${note}\n`);
  }
  if (!hasExternalCheck(input.config.streams, input.customSpecs)) {
    io.err(`${EXTERNAL_DISABLED_LINE}\n`);
  }
  const sourceNote = piPinSourceNote(input);
  if (sourceNote !== undefined) io.out(`${sourceNote}\n`);
  await printStaleFullScan(input, io);
  for (const line of [...preflight.issues, ...preflight.hints]) {
    io.err(`${line}\n`);
  }
  return preflight.issues.length === 0 ? EXIT_CLEAN : EXIT_ERROR;
};

type PreparedScan =
  { readonly exitCode: number } | { readonly input: ResolvedInput };

const prepareScan = async (
  args: ScanArgs,
  io: Io,
  controller: AbortController,
): Promise<PreparedScan> => {
  const first = await resolveInput(args, io, { requirePiProvider: true });
  if (typeof first === "number") {
    return { exitCode: first };
  }
  const resolved = await resolveEndpointPin(first, io);
  warnEnabledEgress(resolved.config, io);
  for (const notice of resolved.gateNotices) {
    io.err(`${notice}\n`);
  }
  const preflightCode = await printPreflight(resolved, io);
  if (preflightCode !== EXIT_CLEAN) {
    return { exitCode: preflightCode };
  }
  if (controller.signal.aborted) {
    io.err("scan stopped before detector creation\n");
    return { exitCode: EXIT_ERROR };
  }
  return { input: resolved };
};

const runResolvedScan = async (
  args: ScanArgs,
  io: Io,
  controller: AbortController,
  central: CentralRun,
  baseline: BaselineOptions | undefined,
): Promise<number> => {
  await warnBaselineInsideTree(args, io);
  const prepared = await prepareScan(args, io, controller);
  if ("exitCode" in prepared) {
    return prepared.exitCode;
  }
  return runPreparedScan(prepared.input, io, controller, central, baseline);
};

/** A failed close must not replace the scan result (or its error). */
const closeCentralRun = (central: CentralRun, io: Io): void => {
  try {
    central.close();
  } catch (error) {
    io.err(`warning: closing history failed: ${String(error)}\n`);
  }
};

/** First SIGINT/SIGTERM/SIGHUP aborts the scan so cleanup can run; a second one
 * means cleanup is not finishing: drop the plaintext gitleaks dirs
 * synchronously and exit at once. `stopped()` names the first signal, so an
 * interrupted scan never reports a clean exit. */
const installStopSignals = (
  controller: AbortController,
): {
  readonly uninstall: () => void;
  readonly stopped: () => (typeof STOP_SIGNALS)[number] | undefined;
} => {
  // eslint-disable-next-line no-restricted-syntax -- set once by the first signal handler, read after the scan returns
  let first: (typeof STOP_SIGNALS)[number] | undefined;
  const onForced = (): void => {
    removeLiveTempDirsSync();
    process.exit(EXIT_SIGNAL_FORCED);
  };
  // One listener per signal: the name comes from the closure, not from the
  // emit argument, which process.emit() callers may omit.
  const onFirst = Object.fromEntries(
    STOP_SIGNALS.map((signal) => [
      signal,
      (): void => {
        first = signal;
        stopState.requested = true;
        for (const name of STOP_SIGNALS) {
          process.removeListener(name, onFirst[name]);
          process.once(name, onForced);
        }
        controller.abort();
      },
    ]),
  ) as Record<(typeof STOP_SIGNALS)[number], () => void>;
  for (const signal of STOP_SIGNALS) process.once(signal, onFirst[signal]);
  return {
    uninstall: () => {
      for (const signal of STOP_SIGNALS) {
        process.removeListener(signal, onFirst[signal]);
        process.removeListener(signal, onForced);
      }
    },
    stopped: () => first,
  };
};

/** Opens the central history; a failure is reported and yields undefined. */
const openCentral = (
  controller: AbortController,
  env: NodeJS.ProcessEnv,
  io: Io,
): CentralRun | undefined => {
  try {
    return openCentralRun(controller, {
      historyPath: env.CODESCAN_HISTORY_PATH,
    });
  } catch (error) {
    io.err(
      centralFailureMessage(
        error,
        env.CODESCAN_HISTORY_PATH ?? defaultHistoryPath(),
      ),
    );
    return undefined;
  }
};

/** Runs `code-scanner scan`: returns the process exit code. */
export const runScanCommand = async (
  args: ScanArgs,
  io: Io,
): Promise<number> => {
  const envSnapshot = { ...io.env };
  const scanIo = { ...io, env: envSnapshot };
  // Key and file first: a rejected baseline must not open the history or
  // take its lease, let alone start a scan.
  const baseline = await prepareBaseline(args, scanIo);
  if (baseline === EXIT_ERROR) {
    return EXIT_ERROR;
  }
  const controller = new AbortController();
  const central = openCentral(controller, envSnapshot, io);
  if (central === undefined) {
    return EXIT_ERROR;
  }
  const stopSignals = installStopSignals(controller);
  try {
    const code = await runResolvedScan(
      args,
      scanIo,
      controller,
      central,
      baseline,
    );
    const signal = stopSignals.stopped();
    return signal === undefined || code === EXIT_ERROR
      ? code
      : STOP_SIGNAL_EXIT[signal];
  } finally {
    stopSignals.uninstall();
    closeCentralRun(central, io);
  }
};
