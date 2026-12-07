// CLI argument layer (spec cli-contract "Flags"): the typed command
// contract and the usage text. The argv parser lives in args-parse.ts —
// re-exported here so consumers keep a single import surface. The parser
// never touches config files or env (merge lives in core
// resolveScanConfig — precedence CLI flag > config > default).

import type { MaskEdge } from "@codescan/core";

export { ArgsError } from "./args-error.js";
export { parseCliArgs } from "./args-parse.js";

/** Mirrors package.json "version" (main.test.ts keeps them equal): the
 * emitted tree sits at a different depth than src, so no runtime lookup. */
export const CLI_VERSION = "0.1.0";

export const USAGE = `code-scanner — local DLP audit of a git repository

Usage:
  code-scanner scan <path> [options]
  code-scanner serve <report-dir> [--port n] [--no-auth]
  code-scanner ui [--port n] [--config <path>]

Scan options:
  --out <dir>             report directory (default <parent>/code-scanner-report-<ts>)
  --streams <list>        comma-separated streams (agw,pi,oss or
                          customDetectors ids; default: oss — external
                          streams agw,pi and custom detectors are opt-in)
  --domains-file <path>   extra internal domains, one per line
  --names-file <path>     FIO roster, one "Surname Name Patronymic" per line
  --max-file-bytes <n>    per-file size cap (positive integer)
  --mask-edge <n>         characters kept visible at each edge of a masked
                          excerpt: 0, 1 or 2 (default 2; 0 hides the value
                          completely, "… [N]")
  --concurrency <n>       rescale all stream defaults (1..128)
  --pi-concurrency <n>    pi stream concurrency (1..128)
  --pi-max-files <n>      pi stream file-count cap (positive integer)
  --pi-batch              batch several small files into one pi call
                          (on by default — the flag is an explicit no-op)
  --no-pi-batch           per-file pi calls — opt out of the default
                          batch mode
  --pi-gate-url <url>     classifier gate before pi: only files scoring at
                          or above the threshold reach pi (local service;
                          a remote address must be https)
  --pi-gate-threshold <p> gate skip threshold 0..1 (default 0.2 — files
                          scoring below it are not sent to pi)
  --pi-gate-model <name>  model name in the gate request (default
                          kev-latest)
  --no-pi-gate            classifier gate off for this run — overrides
                          CODE_SCANNER_PI_GATE_URL and config piGate
  --agw-concurrency <n>   agw stream concurrency (1..128)
  --no-cache              bypass the incremental cache
  --reveal                do not mask excerpts (plaintext report — sensitive)
  --no-fail               exit 0 even when findings exist
  --write-baseline <file> write the keys (keyed hashes, no text) of this run's
                          findings to <file>; both baseline flags need the
                          secret CODESCAN_BASELINE_KEY (16+ characters)
  --baseline <file>       findings whose keys are in <file> do not set exit
                          code 1; the closing line counts them
  --config <path>         code-scanner.config.json (default: auto-discover in repo root)

Serve options:
  --port <n>              loopback port 1..65535 (default 8080)
  --no-auth               disable the token gate (same rules as ui)

Ui options:
  --config <path>         trusted scan configuration for dashboard runs
  --port <n>              dashboard port 1..65535 (default 7070)
  --no-auth               disable the UI token gate (default: a per-launch
                          token is generated and printed in the URL;
                          CODESCAN_UI_TOKEN overrides it)

Other:
  --help                  show this text
  --version               print the version
`;

export interface ScanArgs {
  readonly command: "scan";
  /** Scan target as given on the command line. */
  readonly target: string;
  /** Parsed flag overrides — the CLI tier of the precedence chain. */
  readonly flags: ScanFlagValues;
  /** Explicit --config path, if given. */
  readonly configPath?: string;
  /** `--baseline`: accepted finding keys; matching findings do not set exit 1. */
  readonly baselinePath?: string;
  /** `--write-baseline`: where this run's finding keys are recorded. */
  readonly writeBaselinePath?: string;
}

export interface ScanFlagValues {
  readonly streams?: readonly string[];
  readonly out?: string;
  readonly domainsFile?: string;
  readonly namesFile?: string;
  readonly maxFileBytes?: number;
  readonly maskEdge?: MaskEdge;
  readonly concurrency?: number;
  readonly piConcurrency?: number;
  readonly piMaxFiles?: number;
  readonly piBatch?: boolean;
  readonly piGateUrl?: string;
  readonly piGateThreshold?: number;
  readonly piGateModel?: string;
  readonly noPiGate?: boolean;
  readonly agwConcurrency?: number;
  readonly noCache?: boolean;
  readonly reveal?: boolean;
  readonly noFail?: boolean;
}

export interface ServeArgs {
  readonly command: "serve";
  readonly reportDir: string;
  readonly port: number;
  /** Explicit opt-out of the token gate (see UiArgs). */
  readonly noAuth?: boolean;
}

export interface UiArgs {
  readonly command: "ui";
  readonly configPath?: string;
  readonly port: number;
  /** Explicit opt-out of the token gate — without it the server mints a
   * per-launch token. */
  readonly noAuth?: boolean;
}

export interface HelpArgs {
  readonly command: "help";
}

export interface VersionArgs {
  readonly command: "version";
}

export type ParsedArgs = ScanArgs | ServeArgs | UiArgs | HelpArgs | VersionArgs;
