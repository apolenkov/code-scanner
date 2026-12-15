#!/usr/bin/env node
// Dotenv: `.env` in the current working directory is loaded before main()
// reads any credential — but through a trust filter, because a scanned
// repository can ship its own `.env` (see env-file.ts).

import { resolve } from "node:path";

import { loadDotenv } from "./args/env-file.js";
import { onOutputError } from "./exit-code/output-errors.js";
import { stripTerminalControl } from "./stream-activity/terminal-safe.js";

const blocked = loadDotenv(resolve(".env"));
if (blocked.length > 0) {
  const quoted = blocked.map((key) => `"${key}"`).join(", ");
  process.stderr.write(
    stripTerminalControl(
      `dotenv warning: ignoring ${quoted} from ./.env — these keys are ` +
        `operator-only; export them in the shell instead\n`,
    ),
  );
}

// Dynamic import keeps the env load ordered before any module that might
// touch process.env at evaluation time; `export {}` keeps this a module.
export {};

const setExitCode = (code: number): void => {
  Reflect.set(process, "exitCode", code);
};

[process.stdout, process.stderr].forEach((stream) => {
  stream.on("error", (error: NodeJS.ErrnoException) => {
    onOutputError(error, (code) => process.exit(code));
  });
});

try {
  const { main } = await import("./main.js");
  setExitCode(await main(process.argv.slice(2)));
} catch (error) {
  // A module-evaluation failure would otherwise surface as an unhandled
  // rejection with a stack instead of the contract's exit code 2.
  process.stderr.write(`error: ${error instanceof Error ? error.message : String(error)}\n`);
  setExitCode(2);
}
