// Process I/O boundary shared by the CLI commands (kept out of main.ts so
// command modules do not import the composition root).

import { stripTerminalControl } from "../stream-activity/terminal-safe.js";

export interface Io {
  readonly out: (chunk: string) => void;
  readonly err: (chunk: string) => void;
  /** Trusted channel for app-authored terminal control codes — the TTY
   * progress renderer's overwrite line (progress.ts). External text must
   * never be written through it; absent in tests (falls back to out). */
  readonly rawOut?: (chunk: string) => void;
  readonly env: NodeJS.ProcessEnv;
  readonly isTty: boolean;
}

/** Process terminal boundary: out/err strip control and escape
 * sequences — subprocess stderr, config-declared names and error
 * text are untrusted. rawOut passes through for app-authored codes. */
export const nodeIo: Io = {
  out: (chunk) => process.stdout.write(stripTerminalControl(chunk)),
  err: (chunk) => process.stderr.write(stripTerminalControl(chunk)),
  rawOut: (chunk) => process.stdout.write(chunk),
  env: process.env,
  isTty: process.stdout.isTTY,
};
