// argv → typed command: node:util parseArgs in strict mode — an unknown
// flag or a bad value throws ArgsError, which main() renders as usage on
// stderr + exit 2. The parser never touches config files or env (merge
// lives in core resolveScanConfig — precedence CLI flag > config >
// default). The typed contract stays in args.ts.

import { parseArgs, type ParseArgsOptionsConfig } from "node:util";

import { withOptionalField } from "@codescan/core";

import { DEFAULT_SERVE_PORT } from "../scan-command/serve.js";
import { DEFAULT_UI_PORT } from "../ui/scan-deps/server.js";
import type { HelpArgs, ParsedArgs, ScanArgs, ScanFlagValues, ServeArgs, UiArgs } from "./args.js";
import { ArgsError } from "./args-error.js";
import { intFlag, maskEdgeFlag, rangeFlag } from "./args-numeric.js";

const PORT_MAX = 65_535;
const REMOVED_FLAGS = ["pi-mode", "pi-triage-threshold"] as const;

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
  "pi-mode": { type: "string" },
  "pi-triage-threshold": { type: "string" },
  "agw-concurrency": { type: "string" },
  "no-cache": { type: "boolean" },
  reveal: { type: "boolean" },
  "no-fail": { type: "boolean" },
  "allow-check-errors": { type: "boolean" },
  "fail-on-skip": { type: "boolean" },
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

const stringFlag = (raw: string | undefined, flag: string): string | undefined => {
  if (raw === undefined) return undefined;
  return raw.trim() !== "" ? raw : err(`--${flag} must not be empty`);
};

const rejectRemovedFlags = (v: ScanValues): void => {
  const removed = REMOVED_FLAGS.find((flag) => v[flag] !== undefined);
  if (removed !== undefined) {
    err(`--${removed} was removed (ADR 0009): Pi runs in full mode only`);
  }
};

const streamsFlag = (raw: string | undefined): readonly string[] | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const streams = raw
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  return streams.length > 0 ? streams : err("--streams must list at least one stream name");
};

const onePositional = (positionals: readonly string[], command: string): string => {
  const [only] = positionals;
  return positionals.length === 1 && only !== undefined
    ? only
    : err(`"code-scanner ${command}" takes exactly one positional argument`);
};

const parseCommandArgs = <O extends ParseArgsOptionsConfig>(rest: readonly string[], options: O) =>
  parseArgs({ args: [...rest], options, strict: true, allowPositionals: true });

type ScanValues = ReturnType<typeof parseCommandArgs<typeof SCAN_OPTIONS>>["values"];

const piBatchFlag = (v: ScanValues): boolean | undefined => {
  if (v["no-pi-batch"] === true) return false;
  return v["pi-batch"] === true ? true : undefined;
};

const booleanFlag = (raw: boolean | undefined): true | undefined =>
  raw === true ? true : undefined;

const scanFlagsFrom = (v: ScanValues): ScanFlagValues => ({
  ...withOptionalField("streams", streamsFlag(v.streams)),
  ...withOptionalField("out", stringFlag(v.out, "out")),
  ...withOptionalField("domainsFile", stringFlag(v["domains-file"], "domains-file")),
  ...withOptionalField("namesFile", stringFlag(v["names-file"], "names-file")),
  ...withOptionalField("maxFileBytes", intFlag(v["max-file-bytes"], "max-file-bytes")),
  ...withOptionalField("maskEdge", maskEdgeFlag(v["mask-edge"])),
  ...withOptionalField("concurrency", rangeFlag(v.concurrency, "concurrency")),
  ...withOptionalField("piConcurrency", rangeFlag(v["pi-concurrency"], "pi-concurrency")),
  ...withOptionalField("piMaxFiles", intFlag(v["pi-max-files"], "pi-max-files")),
  // The conflict is rejected in parseScan before this mapping runs.
  ...withOptionalField("piBatch", piBatchFlag(v)),
  ...withOptionalField("agwConcurrency", rangeFlag(v["agw-concurrency"], "agw-concurrency")),
  ...withOptionalField("noCache", booleanFlag(v["no-cache"])),
  ...withOptionalField("reveal", booleanFlag(v.reveal)),
  ...withOptionalField("noFail", booleanFlag(v["no-fail"])),
  ...withOptionalField("allowCheckErrors", booleanFlag(v["allow-check-errors"])),
  ...withOptionalField("failOnSkip", booleanFlag(v["fail-on-skip"])),
});

const configOption = (path: string | undefined) =>
  withOptionalField("configPath", stringFlag(path, "config"));

const parseScan = (rest: readonly string[]): ScanArgs | HelpArgs => {
  const parsed = parseCommandArgs(rest, SCAN_OPTIONS);
  const v = parsed.values;
  if (v.help === true) {
    return { command: "help" };
  }
  rejectRemovedFlags(v);
  if (v["pi-batch"] === true && v["no-pi-batch"] === true) {
    err("--pi-batch and --no-pi-batch are mutually exclusive");
  }
  return {
    command: "scan",
    target: onePositional(parsed.positionals, "scan"),
    flags: scanFlagsFrom(v),
    ...configOption(v.config),
    ...withOptionalField("baselinePath", stringFlag(v.baseline, "baseline")),
    ...withOptionalField("writeBaselinePath", stringFlag(v["write-baseline"], "write-baseline")),
  };
};

const parseServe = (rest: readonly string[]): ServeArgs | HelpArgs => {
  const parsed = parseCommandArgs(rest, SERVE_OPTIONS);
  const v = parsed.values;
  if (v.help === true) {
    return { command: "help" };
  }
  const port = rangeFlag(v.port, "port", { min: 1, max: PORT_MAX }) ?? DEFAULT_SERVE_PORT;
  return {
    command: "serve",
    reportDir: onePositional(parsed.positionals, "serve"),
    port,
    ...(v["no-auth"] === true ? { noAuth: true } : {}),
  };
};

const parseUi = (rest: readonly string[]): UiArgs | HelpArgs => {
  const parsed = parseCommandArgs(rest, UI_OPTIONS);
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
    port: rangeFlag(v.port, "port", { min: 1, max: PORT_MAX }) ?? DEFAULT_UI_PORT,
    ...(v["no-auth"] === true ? { noAuth: true } : {}),
  };
};

const parseKnown = (command: "scan" | "serve" | "ui", rest: readonly string[]): ParsedArgs => {
  if (command === "scan") return parseScan(rest);
  if (command === "serve") return parseServe(rest);
  return parseUi(rest);
};

const parseSpecial = (command: string | undefined): ParsedArgs => {
  if (command === "--help" || command === "-h" || command === "help") return { command: "help" };
  if (command === "--version") return { command: "version" };
  if (command === undefined) {
    return err("no command given — expected " + '"scan", "serve" or "ui"');
  }
  return err(`unknown command "${command}"`);
};

const parseCommand = (command: string | undefined, rest: readonly string[]): ParsedArgs => {
  if (command === "scan" || command === "serve" || command === "ui") {
    return parseKnown(command, rest);
  }
  return parseSpecial(command);
};

/** Parses argv (without node/script). Throws ArgsError on unknown flags,
 * bad values and wrong arity — main() maps it to usage + exit 2. */
export const parseCliArgs = (argv: readonly string[]): ParsedArgs => {
  const [command, ...rest] = argv;
  try {
    return parseCommand(command, rest);
  } catch (error) {
    // node:util strict-mode errors (unknown option, missing value) —
    // re-wrap as ArgsError so main() has one usage-error channel.
    if (error instanceof ArgsError) {
      throw error;
    }
    return err(error instanceof Error ? error.message : String(error));
  }
};
