// Composition root (spec cli-contract): argv → command dispatch. The
// scan path lives in scan-command.ts; serve in serve.ts. stdout carries
// progress + the final summary; stderr carries warnings and preflight
// issues. Exit codes: 0 clean / 1 findings / 2 config-or-infra error /
// 3 files could not be checked or, with --fail-on-skip, were skipped
// (--no-fail maps 1 → 0, --allow-check-errors maps 3 → 0; a skip still
// maps to 3 under either flag). Logs never carry file content or secrets.

import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import { removeLiveTempDirsSync } from "@codescan/detectors";
import { defaultHistoryPath, openHistory } from "@codescan/history";

import type { ParsedArgs } from "./args.js";
import { ArgsError, CLI_VERSION, parseCliArgs, USAGE } from "./args.js";
import {
  EXIT_CLEAN,
  EXIT_ERROR,
  EXIT_SIGNAL_FORCED,
  STOP_SIGNALS,
  stopState,
} from "./exit-codes.js";
import { type Io, nodeIo } from "./io.js";
import { runScanCommand } from "./scan-command.js";
import { serveReport } from "./serve.js";
import { uiReadStoreFrom } from "./ui/read.js";
import {
  createUiDriftProbe,
  createUiRunManager,
  type UiRunManager,
} from "./ui/run-manager.js";
import { createUiServer } from "./ui/server.js";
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
    io.out(
      `serving ${parsed.reportDir} at ${handle.url}${suffix} — Ctrl+C to stop\n`,
    );
    return EXIT_CLEAN;
  } catch (error) {
    io.err(
      `serve error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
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

/** Ctrl+C / SIGTERM / SIGHUP: abort running scans so they flush the cache and
 * release the central lease, then close the server and the store. A
 * second signal removes the live gitleaks dirs and exits at once. */
const installUiShutdown = (
  runManager: UiRunManager,
  handle: { readonly close: () => Promise<void> },
  store: { readonly close: () => void },
  io: Io,
): void => {
  const onSignal = (): void => {
    stopState.requested = true;
    for (const signal of STOP_SIGNALS) process.removeListener(signal, onSignal);
    // The graceful shutdown never finishes in this case, so a running
    // scan's plaintext gitleaks dir would outlive the process.
    const onForced = (): void => {
      removeLiveTempDirsSync();
      process.exit(EXIT_SIGNAL_FORCED);
    };
    for (const signal of STOP_SIGNALS) process.once(signal, onForced);
    void (async () => {
      // Each step isolated: a rejecting shutdown must not leave the HTTP
      // server unclosed (or vice versa), and both failures must be reported.
      for (const step of [runManager.shutdown, handle.close]) {
        try {
          await step();
        } catch (error) {
          io.err(
            `ui shutdown error: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        }
      }
      store.close();
    })();
  };
  for (const signal of STOP_SIGNALS) process.once(signal, onSignal);
};

const uiCommand = async (
  parsed: Extract<ParsedArgs, { command: "ui" }>,
  io: Io,
): Promise<number> => {
  // CODESCAN_HISTORY_PATH overrides the central db for tests/dev.
  const historyPath = io.env.CODESCAN_HISTORY_PATH ?? defaultHistoryPath();
  const store = openHistory(historyPath);
  const { token, generated } = uiToken(parsed, io.env);
  try {
    const runManager = createUiRunManager({
      store,
      historyPath,
      env: io.env,
      ...(parsed.configPath === undefined
        ? {}
        : { inputDeps: { configPath: parsed.configPath } }),
      warn: (line) => io.err(`${line}\n`),
    });
    const handle = await createUiServer({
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
    const suffix = generated === true ? `?token=${token ?? ""}` : "";
    installUiShutdown(runManager, handle, store, io);
    io.out(`serving dashboard at ${handle.url}${suffix} — Ctrl+C to stop\n`);
    return EXIT_CLEAN;
  } catch (error) {
    store.close();
    io.err(
      `ui error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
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
export const main = async (
  argv: readonly string[],
  io: Io = nodeIo,
): Promise<number> => {
  try {
    return await dispatch(parseCliArgs(argv), io);
  } catch (error) {
    if (error instanceof ArgsError) {
      io.err(`${error.message}\n\n${USAGE}`);
      return EXIT_ERROR;
    }
    // Infra/runtime failure (discovery, fs, config, adapter throws): the
    // contract is a concise message + exit 2 — rethrowing would surface a
    // stack as an unhandled rejection with exit 1 (the findings code).
    io.err(
      `error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return EXIT_ERROR;
  }
};
