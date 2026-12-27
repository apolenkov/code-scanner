// Composition root (spec cli-contract): argv → command dispatch. The
// scan path lives in scan-command.ts; serve in serve.ts. stdout carries
// progress + the final summary; stderr carries warnings and preflight
// issues. Exit codes: 0 clean / 1 findings / 2 config-or-infra error /
// 3 files could not be checked or, with --fail-on-skip, were skipped
// (--no-fail maps 1 → 0, --allow-check-errors maps 3 → 0; a skip still
// maps to 3 under either flag). Logs never carry file content or secrets.

import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readConfigFile } from "@codescan/core";
import { removeLiveTempDirsSync } from "@codescan/detectors";
import { defaultHistoryPath, openHistory } from "@codescan/history";

import type { ParsedArgs } from "./args/args.js";
import { CLI_VERSION, isArgsError, parseCliArgs, USAGE } from "./args/args.js";
import {
  EXIT_CLEAN,
  EXIT_ERROR,
  EXIT_SIGNAL_FORCED,
  requestStop,
  STOP_SIGNALS,
} from "./exit-code/exit-codes.js";
import { type Io, nodeIo } from "./process/io.js";
import { runScanCommand } from "./scan-command/scan-command.js";
import { serveReport } from "./scan-command/serve.js";
import { uiReadStoreFrom } from "./ui/read/read.js";
import {
  createUiDriftProbe,
  createUiRunManager,
  type UiRunManager,
} from "./ui/run-manager/run-manager.js";
import { createUiServer } from "./ui/server/server.js";
import { resolveUiStaticDir } from "./ui/static.js";

const serveCommand = async (
  parsed: Extract<ParsedArgs, { command: "serve" }>,
  io: Io,
): Promise<number> => {
  try {
    const { token, generated } = uiToken(parsed, io.env);
    const handle = await serveReport(parsed.reportDir, {
      port: parsed.port,
      ...(token === undefined ? {} : { token }),
    });
    const suffix = generated === true ? `?token=${token ?? ""}` : "";
    io.out(`serving ${parsed.reportDir} at ${handle.url}${suffix} — Ctrl+C to stop\n`);
    return EXIT_CLEAN;
  } catch (error) {
    io.err(`serve error: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_ERROR;
  }
};

/** Token gate is on by default: the dashboard can start scans and read
 * history, so every local process must not get a free API. Precedence:
 * --no-auth (explicit opt-out) > CODESCAN_UI_TOKEN > generated per
 * launch. Only the generated token is printed — an operator-supplied
 * env secret never reaches stdout. */
const uiToken = (
  parsed: Extract<ParsedArgs, { command: "ui" | "serve" }>,
  env: NodeJS.ProcessEnv,
): { readonly token?: string; readonly generated?: true } => {
  if (parsed.noAuth === true) {
    return {};
  }
  const envToken = env.CODESCAN_UI_TOKEN;
  if (envToken !== undefined && envToken !== "") {
    return { token: envToken };
  }
  return { token: randomUUID(), generated: true };
};

const runShutdownSteps = async (steps: readonly (() => Promise<void>)[], io: Io): Promise<void> => {
  const [step, ...rest] = steps;
  if (step === undefined) return;
  try {
    await step();
  } catch (error) {
    io.err(`ui shutdown error: ${error instanceof Error ? error.message : String(error)}\n`);
  }
  await runShutdownSteps(rest, io);
};

interface UiShutdownInput {
  readonly runManager: UiRunManager;
  readonly handle: { readonly close: () => Promise<void> };
  readonly store: { readonly close: () => void };
  readonly io: Io;
}

/** Ctrl+C / SIGTERM / SIGHUP: abort running scans so they flush the cache and
 * release the central lease, then close the server and the store. A
 * second signal removes the live gitleaks dirs and exits at once. */
const installUiShutdown = ({ runManager, handle, store, io }: UiShutdownInput): void => {
  const onForced = (): void => {
    removeLiveTempDirsSync();
    process.exit(EXIT_SIGNAL_FORCED);
  };
  const onSignal = (): void => {
    requestStop();
    STOP_SIGNALS.forEach((signal) => process.removeListener(signal, onSignal));
    // The graceful shutdown never finishes in this case, so a running
    // scan's plaintext gitleaks dir would outlive the process.
    STOP_SIGNALS.forEach((signal) => process.once(signal, onForced));
    void (async () => {
      // Each step isolated: a rejecting shutdown must not leave the HTTP
      // server unclosed (or vice versa), and both failures must be reported.
      await runShutdownSteps([runManager.shutdown, handle.close], io);
      store.close();
    })();
  };
  STOP_SIGNALS.forEach((signal) => process.once(signal, onSignal));
};

interface UiManagerInput {
  readonly parsed: Extract<ParsedArgs, { command: "ui" }>;
  readonly io: Io;
  readonly store: ReturnType<typeof openHistory>;
  readonly historyPath: string;
}

const createUiManager = ({ parsed, io, store, historyPath }: UiManagerInput): UiRunManager =>
  createUiRunManager({
    store,
    historyPath,
    env: io.env,
    ...(parsed.configPath === undefined ? {} : { inputDeps: { configPath: parsed.configPath } }),
    warn: (line) => {
      io.err(`${line}\n`);
    },
  });

interface UiServerOptionsInput extends UiManagerInput {
  readonly runManager: UiRunManager;
  readonly token: string | undefined;
}

const uiServerOptions = ({ parsed, store, runManager, token }: UiServerOptionsInput) => ({
  store: uiReadStoreFrom(store),
  runManager,
  driftProbe: createUiDriftProbe(store),
  // apps/dashboard/dist — resolved from either src/ or dist/.
  staticDir:
    resolveUiStaticDir(import.meta.url) ??
    fileURLToPath(new URL("../../dashboard/dist", import.meta.url)),
  port: parsed.port,
  ...(token === undefined ? {} : { token }),
});

// An explicit operator config must be valid before the dashboard opens its store.
const requireUiConfig = async (configPath: string | undefined): Promise<void> => {
  if (configPath === undefined) return;
  const path = resolve(configPath);
  if ((await readConfigFile(path)) === undefined) {
    throw new Error(`config file not found: ${path}`);
  }
};

const uiCommand = async (
  parsed: Extract<ParsedArgs, { command: "ui" }>,
  io: Io,
): Promise<number> => {
  await requireUiConfig(parsed.configPath);
  // CODESCAN_HISTORY_PATH overrides the central db for tests/dev.
  const historyPath = io.env.CODESCAN_HISTORY_PATH ?? defaultHistoryPath();
  const store = openHistory(historyPath);
  const { token, generated } = uiToken(parsed, io.env);
  try {
    const runManager = createUiManager({ parsed, io, store, historyPath });
    const handle = await createUiServer(
      uiServerOptions({ parsed, io, store, historyPath, runManager, token }),
    );
    const suffix = generated === true ? `?token=${token ?? ""}` : "";
    installUiShutdown({ runManager, handle, store, io });
    io.out(`serving dashboard at ${handle.url}${suffix} — Ctrl+C to stop\n`);
    return EXIT_CLEAN;
  } catch (error) {
    store.close();
    io.err(`ui error: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_ERROR;
  }
};

const dispatch = async (parsed: ParsedArgs, io: Io): Promise<number> => {
  switch (parsed.command) {
    case "help":
      io.out(USAGE);
      return EXIT_CLEAN;
    case "version":
      io.out(`${CLI_VERSION}\n`);
      return EXIT_CLEAN;
    case "serve":
      return serveCommand(parsed, io);
    case "ui":
      return uiCommand(parsed, io);
    case "scan":
      return runScanCommand(parsed, io);
  }
};

/** Entry point — maps argv to an exit code. Injectable Io for tests. */
export const main = async (argv: readonly string[], io: Io = nodeIo): Promise<number> => {
  try {
    return await dispatch(parseCliArgs(argv), io);
  } catch (error) {
    if (isArgsError(error)) {
      io.err(`${error.message}\n\n${USAGE}`);
      return EXIT_ERROR;
    }
    // Infra/runtime failure (discovery, fs, config, adapter throws): the
    // contract is a concise message + exit 2 — rethrowing would surface a
    // stack as an unhandled rejection with exit 1 (the findings code).
    io.err(`error: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_ERROR;
  }
};
