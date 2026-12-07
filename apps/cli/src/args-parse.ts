// argv → typed command: node:util parseArgs in strict mode — an unknown
// flag or a bad value throws ArgsError, which main() renders as usage on
// stderr + exit 2. The parser never touches config files or env (merge
// lives in core resolveScanConfig — precedence CLI flag > config >
// default). The typed contract stays in args.ts.

import { parseArgs } from "node:util";

import type {
  HelpArgs,
  ParsedArgs,
  ScanArgs,
  ScanFlagValues,
  ServeArgs,
  UiArgs,
} from "./args.js";
import { ArgsError } from "./args-error.js";
import { gateFlagsFrom, rejectUnusableGate } from "./args-gate.js";
import { intFlag, maskEdgeFlag, rangeFlag } from "./args-numeric.js";
import { DEFAULT_SERVE_PORT } from "./serve.js";
import { DEFAULT_UI_PORT } from "./ui-server.js";

const PORT_MAX = 65_535;

const SCAN_OPTIONS = {
  out: { type: "string" },
  streams: { type: "string" },
  "domains-file": { type: "string" },
  "names-file": { type: "string" },
  "max-file-bytes": { type: "string" },
  "mask-edge": { type: "string" },
  concurrency: { type: "string" },
  "pi-concurrency": { type: "string" },
  "pi-max-files": { type: "string" },
  "pi-batch": { type: "boolean" },
  "no-pi-batch": { type: "boolean" },
  "pi-gate-url": { type: "string" },
  "pi-gate-threshold": { type: "string" },
  "pi-gate-model": { type: "string" },
  "no-pi-gate": { type: "boolean" },
  "pi-mode": { type: "string" },
  "pi-triage-threshold": { type: "string" },
  "agw-concurrency": { type: "string" },
  "no-cache": { type: "boolean" },
  reveal: { type: "boolean" },
  "no-fail": { type: "boolean" },
  baseline: { type: "string" },
  "write-baseline": { type: "string" },
  config: { type: "string" },
  help: { type: "boolean" },
} as const;

const SERVE_OPTIONS = {
  port: { type: "string" },
  "no-auth": { type: "boolean" },
  help: { type: "boolean" },
} as const;

const UI_OPTIONS = {
  ...SERVE_OPTIONS,
  config: SCAN_OPTIONS.config,
} as const;

const err = (message: string): never => {
  throw new ArgsError(message);
};

const stringFlag = (
  raw: string | undefined,
  flag: string,
): string | undefined =>
  raw === undefined
    ? undefined
    : raw.trim() !== ""
      ? raw
      : err(`--${flag} must not be empty`);

const rejectRemovedFlags = (v: ScanValues): void => {
  for (const flag of ["pi-mode", "pi-triage-threshold"] as const) {
    if (v[flag] !== undefined) {
      err(`--${flag} was removed (ADR 0009): Pi runs in full mode only`);
    }
  }
};

const streamsFlag = (
  raw: string | undefined,
): readonly string[] | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const streams = raw
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  return streams.length > 0
    ? streams
    : err("--streams must list at least one stream name");
};

const onePositional = (
  positionals: readonly string[],
  command: string,
): string => {
  const [only] = positionals;
  return positionals.length === 1 && only !== undefined
    ? only
    : err(`"code-scanner ${command}" takes exactly one positional argument`);
};

type ScanValues = ReturnType<
  typeof parseArgs<{ options: typeof SCAN_OPTIONS }>
>["values"];

/** Adds `key: value` only when defined — flags stay absent-vs-false
 * distinct so the merge layer can see "not given". */
const withOpt = <K extends string, V>(
  key: K,
  value: V | undefined,
): Readonly<Partial<Record<K, V>>> => {
  if (value === undefined) {
    return {} as Partial<Record<K, V>>;
  }
  return { [key]: value } as Record<K, V>;
};

const scanFlagsFrom = (v: ScanValues): ScanFlagValues => ({
  ...withOpt("streams", streamsFlag(v.streams)),
  ...withOpt("out", stringFlag(v.out, "out")),
  ...withOpt("domainsFile", stringFlag(v["domains-file"], "domains-file")),
  ...withOpt("namesFile", stringFlag(v["names-file"], "names-file")),
  ...withOpt("maxFileBytes", intFlag(v["max-file-bytes"], "max-file-bytes")),
  ...withOpt("maskEdge", maskEdgeFlag(v["mask-edge"])),
  ...withOpt("concurrency", rangeFlag(v.concurrency, "concurrency")),
  ...withOpt("piConcurrency", rangeFlag(v["pi-concurrency"], "pi-concurrency")),
  ...withOpt("piMaxFiles", intFlag(v["pi-max-files"], "pi-max-files")),
  ...gateFlagsFrom(v),
  // The conflict is rejected in parseScan before this mapping runs.
  ...withOpt(
    "piBatch",
    v["no-pi-batch"] === true
      ? false
      : v["pi-batch"] === true
        ? true
        : undefined,
  ),
  ...withOpt(
    "agwConcurrency",
    rangeFlag(v["agw-concurrency"], "agw-concurrency"),
  ),
  ...withOpt("noCache", v["no-cache"] === true ? true : undefined),
  ...withOpt("reveal", v.reveal === true ? true : undefined),
  ...withOpt("noFail", v["no-fail"] === true ? true : undefined),
});

const configOption = (path: string | undefined) =>
  withOpt("configPath", stringFlag(path, "config"));

const parseScan = (rest: readonly string[]): ScanArgs | HelpArgs => {
  const parsed = parseArgs({
    args: [...rest],
    options: SCAN_OPTIONS,
    strict: true,
    allowPositionals: true,
  });
  const v = parsed.values;
  if (v.help === true) {
    return { command: "help" };
  }
  rejectRemovedFlags(v);
  if (v["pi-batch"] === true && v["no-pi-batch"] === true) {
    err("--pi-batch and --no-pi-batch are mutually exclusive");
  }
  if (v["no-pi-gate"] === true && v["pi-gate-url"] !== undefined) {
    err("--no-pi-gate and --pi-gate-url are mutually exclusive");
  }
  rejectUnusableGate(v);
  return {
    command: "scan",
    target: onePositional(parsed.positionals, "scan"),
    flags: scanFlagsFrom(v),
    ...configOption(v.config),
    ...withOpt("baselinePath", stringFlag(v.baseline, "baseline")),
    ...withOpt(
      "writeBaselinePath",
      stringFlag(v["write-baseline"], "write-baseline"),
    ),
  };
};

const parseServe = (rest: readonly string[]): ServeArgs | HelpArgs => {
  const parsed = parseArgs({
    args: [...rest],
    options: SERVE_OPTIONS,
    strict: true,
    allowPositionals: true,
  });
  const v = parsed.values;
  if (v.help === true) {
    return { command: "help" };
  }
  const port = rangeFlag(v.port, "port", 1, PORT_MAX) ?? DEFAULT_SERVE_PORT;
  return {
    command: "serve",
    reportDir: onePositional(parsed.positionals, "serve"),
    port,
    ...(v["no-auth"] === true ? { noAuth: true } : {}),
  };
};

const parseUi = (rest: readonly string[]): UiArgs | HelpArgs => {
  const parsed = parseArgs({
    args: [...rest],
    options: UI_OPTIONS,
    strict: true,
    allowPositionals: true,
  });
  const v = parsed.values;
  if (v.help === true) {
    return { command: "help" };
  }
  if (parsed.positionals.length > 0) {
    return err('"code-scanner ui" takes no positional arguments');
  }
  return {
    command: "ui",
    ...configOption(v.config),
    port: rangeFlag(v.port, "port", 1, PORT_MAX) ?? DEFAULT_UI_PORT,
    ...(v["no-auth"] === true ? { noAuth: true } : {}),
  };
};

/** Parses argv (without node/script). Throws ArgsError on unknown flags,
 * bad values and wrong arity — main() maps it to usage + exit 2. */
export const parseCliArgs = (argv: readonly string[]): ParsedArgs => {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case "scan":
        return parseScan(rest);
      case "serve":
        return parseServe(rest);
      case "ui":
        return parseUi(rest);
      case "--help":
      case "-h":
      case "help":
        return { command: "help" };
      case "--version":
        return { command: "version" };
      case undefined:
        return err("no command given — expected " + '"scan", "serve" or "ui"');
      default:
        return err(`unknown command "${command}"`);
    }
  } catch (error) {
    // node:util strict-mode errors (unknown option, missing value) —
    // re-wrap as ArgsError so main() has one usage-error channel.
    if (error instanceof ArgsError) {
      throw error;
    }
    return err(error instanceof Error ? error.message : String(error));
  }
};
