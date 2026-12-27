// Scan command (spec cli-contract): runs preflight, wires detectors +
// deps, executes runScan, writes the report, maps the outcome to an exit
// code. Config resolution lives in scan-input.ts; the resolved-scan
// lifecycle (workspace, sinks, executeScan) lives in scan-execute.ts.
// Logs never carry file content or secrets.

import { access } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import { AGW_BASE_URL_ENV, piProfileDir, removeLiveTempDirsSync } from "@codescan/detectors";
import { defaultHistoryPath } from "@codescan/history";

import type { ScanArgs } from "../args/args.js";
import type { BaselineOptions } from "../baseline/scan-baseline.js";
import { prepareBaseline, warnBaselineInsideTree } from "../baseline/scan-baseline.js";
import { centralFailureMessage } from "../central/failure.js";
import type { CentralRun } from "../central/history.js";
import { openCentralRun } from "../central/history.js";
import {
  EXIT_CLEAN,
  EXIT_ERROR,
  EXIT_SIGNAL_FORCED,
  isStopRequested,
  requestStop,
  STOP_SIGNAL_EXIT,
  STOP_SIGNALS,
} from "../exit-code/exit-codes.js";
import { EXTERNAL_DISABLED_LINE, hasExternalCheck } from "../exit-code/external-checks.js";
import { piPinSourceNote, resolveEndpointPin } from "../pi/endpoint-resolve.js";
import { fullScanDir, readFullScanMark, staleFullScanNote } from "../pi/full-scan-mark.js";
import type { HttpProbe } from "../preflight/preflight.js";
import { runPreflight } from "../preflight/preflight.js";
import { piPreflightFields } from "../preflight/preflight-pi.js";
import { execProbe, httpProbeOnce } from "../preflight/tool-probe.js";
import type { Io } from "../process/io.js";
import { warnEnabledEgress } from "../run-report/run-report.js";
import { createStateCell } from "../state/state-cell.js";
import { runPreparedScan } from "./scan-execute.js";
import type { ResolvedInput } from "./scan-input.js";
import { resolveInput } from "./scan-input.js";

const PROBE_ATTEMPTS = 3;
const PROBE_RETRY_MS = 1500;

/** Health probes flap with the network — a single dropped probe must not
 * fail preflight, so the GET repeats within a small fixed budget. */
const httpProbe = async (
  url: string,
  signal: AbortSignal,
  attemptsLeft = PROBE_ATTEMPTS,
): Promise<HttpProbe> => {
  const probe = await httpProbeOnce(url, undefined, signal);
  if (signal.aborted || probe.ok || attemptsLeft === 1) {
    return probe;
  }
  await delay(PROBE_RETRY_MS, undefined, { signal }).catch(() => undefined);
  return httpProbe(url, signal, attemptsLeft - 1);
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
const printStaleFullScan = async (input: ResolvedInput, io: Io): Promise<void> => {
  if (input.piPinSource !== "endpoint") return;
  const stale = staleFullScanNote(Date.now(), await readFullScanMark(fullScanDir(io.env)));
  if (stale !== undefined) io.out(`${stale}\n`);
};

const preflightInputOf = (input: ResolvedInput, io: Io) => ({
  targetDir: input.targetDir,
  configDir: input.configDir,
  streams: input.config.streams,
  customDetectors: input.customSpecs,
  internalDomainCount: input.internalDomains.length,
  agwBaseUrl: io.env[AGW_BASE_URL_ENV],
  piProfileDir: piProfileDir(),
  ...piPreflightFields(input.config),
});

const preflightDepsOf = (io: Io, signal: AbortSignal) => ({
  exec: execProbe(io.env, undefined, signal),
  env: io.env,
  probeUrl: (url: string) => httpProbe(url, signal),
  exists: existsProbe,
});

const printPreflightLines = async (
  input: ResolvedInput,
  preflight: Awaited<ReturnType<typeof runPreflight>>,
  io: Io,
): Promise<void> => {
  preflight.notes.forEach((note) => {
    io.out(`${note}\n`);
  });
  if (!hasExternalCheck(input.config.streams, input.customSpecs)) {
    io.err(`${EXTERNAL_DISABLED_LINE}\n`);
  }
  const sourceNote = piPinSourceNote(input);
  if (sourceNote !== undefined) io.out(`${sourceNote}\n`);
  await printStaleFullScan(input, io);
  [...preflight.issues, ...preflight.hints].forEach((line) => {
    io.err(`${line}\n`);
  });
};

const printPreflight = async (
  input: ResolvedInput,
  io: Io,
  signal: AbortSignal,
): Promise<number> => {
  const preflight = await runPreflight(preflightInputOf(input, io), preflightDepsOf(io, signal));
  if (signal.aborted) return EXIT_ERROR;
  await printPreflightLines(input, preflight, io);
  return preflight.issues.length === 0 ? EXIT_CLEAN : EXIT_ERROR;
};

type PreparedScan = { readonly exitCode: number } | { readonly input: ResolvedInput };

const prepareScan = async (
  args: ScanArgs,
  io: Io,
  controller: AbortController,
): Promise<PreparedScan> => {
  const first = await resolveInput(args, io);
  if (typeof first === "number") {
    return { exitCode: first };
  }
  const resolved = await resolveEndpointPin(first, io);
  warnEnabledEgress(resolved.config, io);
  resolved.inputNotices.forEach((notice) => {
    io.err(`${notice}\n`);
  });
  const preflightCode = await printPreflight(resolved, io, controller.signal);
  if (controller.signal.aborted) {
    io.err("scan stopped before detector creation\n");
    // The outer handler maps an actual stop to the first signal's code.
    // A lost history lease also aborts this controller and remains fatal.
    return { exitCode: isStopRequested() ? STOP_SIGNAL_EXIT.SIGINT : EXIT_ERROR };
  }
  if (preflightCode !== EXIT_CLEAN) {
    return { exitCode: preflightCode };
  }
  return { input: resolved };
};

interface ResolvedScanInput {
  readonly args: ScanArgs;
  readonly io: Io;
  readonly controller: AbortController;
  readonly central: CentralRun;
  readonly baseline: BaselineOptions | undefined;
}

const runResolvedScan = async ({
  args,
  io,
  controller,
  central,
  baseline,
}: ResolvedScanInput): Promise<number> => {
  await warnBaselineInsideTree(args, io);
  const prepared = await prepareScan(args, io, controller);
  if ("exitCode" in prepared) {
    return prepared.exitCode;
  }
  return runPreparedScan(prepared.input, { io, controller, central, baseline });
};

/** A failed close must not replace the scan result (or its error). */
const closeCentralRun = (central: CentralRun, io: Io): void => {
  try {
    central.close();
  } catch (error) {
    io.err(`warning: closing history failed: ${String(error)}\n`);
  }
};

type StopSignal = (typeof STOP_SIGNALS)[number];

interface StopSignalHandlers {
  readonly uninstall: () => void;
  readonly stopped: () => StopSignal | undefined;
}

const onForcedStop = (): void => {
  removeLiveTempDirsSync();
  process.exit(EXIT_SIGNAL_FORCED);
};

const registerHandlers = (handlers: Record<StopSignal, () => void>): void => {
  STOP_SIGNALS.forEach((signal) => process.once(signal, handlers[signal]));
};

const uninstallHandlers = (handlers: Record<StopSignal, () => void>): void => {
  STOP_SIGNALS.forEach((signal) => {
    process.removeListener(signal, handlers[signal]);
    process.removeListener(signal, onForcedStop);
  });
};

/** First SIGINT/SIGTERM/SIGHUP aborts the scan so cleanup can run; a second one
 * means cleanup is not finishing: drop the plaintext gitleaks dirs
 * synchronously and exit at once. `stopped()` names the first signal, so an
 * interrupted scan never reports a clean exit. */
const installStopSignals = (controller: AbortController): StopSignalHandlers => {
  const first = createStateCell<StopSignal | undefined>(undefined);
  // One listener per signal: the name comes from the closure, not from the
  // emit argument, which process.emit() callers may omit.
  const handlers = Object.fromEntries(
    STOP_SIGNALS.map((signal) => [
      signal,
      (): void => {
        first.set(signal);
        requestStop();
        STOP_SIGNALS.forEach((name) => {
          process.removeListener(name, handlers[name]);
          process.once(name, onForcedStop);
        });
        controller.abort();
      },
    ]),
  ) as Record<StopSignal, () => void>;
  registerHandlers(handlers);
  return {
    uninstall: () => {
      uninstallHandlers(handlers);
    },
    stopped: () => first.get(),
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
    io.err(centralFailureMessage(error, env.CODESCAN_HISTORY_PATH ?? defaultHistoryPath()));
    return undefined;
  }
};

/** Runs `code-scanner scan`: returns the process exit code. */
export const runScanCommand = async (args: ScanArgs, io: Io): Promise<number> => {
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
    const code = await runResolvedScan({
      args,
      io: scanIo,
      controller,
      central,
      baseline,
    });
    const signal = stopSignals.stopped();
    return signal === undefined || code === EXIT_ERROR ? code : STOP_SIGNAL_EXIT[signal];
  } finally {
    stopSignals.uninstall();
    closeCentralRun(central, io);
  }
};
