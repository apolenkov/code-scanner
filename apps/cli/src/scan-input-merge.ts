// The flags > env > file > defaults merge of scan-input resolution: the
// repo-local trust strip, the removed-key check, the gate env tier and
// the final resolveScanConfig call. Split from scan-input.ts so the file
// stays inside the lint line budget.

import type { ResolvedScanConfig, ScanFileConfig } from "@codescan/core";
import {
  CONFIG_FILE_NAME,
  REMOVED_STREAM_ID,
  REMOVED_STREAM_MESSAGE,
  resolveScanConfig,
  SCAN_DEFAULTS,
  unknownStreamNames,
} from "@codescan/core";
import { defaultWorkerCount } from "@codescan/detectors";

import type { ScanArgs } from "./args.js";
import { EXIT_ERROR } from "./exit-codes.js";
import type { Io } from "./io.js";

/** Message the UI classifies by: exported so the producer and the consumer
 * share one string instead of coupling to free-form text. */
export const UNKNOWN_STREAMS_MESSAGE = "unknown streams";

const configError = (io: Io, message: string): number => {
  io.err(`config error: ${message}\n`);
  return EXIT_ERROR;
};

/** Config keys removed by ADR 0009. An explicit `--config` that still sets
 * one is an error; the repo-local file only warns (see untrustedFileConfig). */
const REMOVED_KEYS = [
  "laya",
  "piMode",
  "piTriageThreshold",
] as const satisfies readonly (keyof ScanFileConfig)[];

/** Repo-local config is untrusted input (spec cli-contract, config-trust
 * requirement): only benign tuning keys apply — `schemaVersion`,
 * `concurrency`, `cache.enabled`. Everything that steers detection
 * coverage (`streams`, `maxFileBytes`, `piMaxFiles`, `fioTaskTimeoutMs`),
 * report disclosure (`maskEdge`: how much of a secret the report shows),
 * subprocesses or egress (`customDetectors`, the `piBatch*` lane),
 * result-reuse provenance (`pi`), or file paths
 * (`domainsFile`, `namesFile`, `out`, `cache.dir`) must come from an
 * explicit operator-chosen `--config` file. */
const REPO_LOCAL_STRIPPED_KEYS = [
  "streams",
  "maxFileBytes",
  "maskEdge",
  "domainsFile",
  "namesFile",
  "piMaxFiles",
  "piBatch",
  "piBatchMaxFiles",
  "piBatchMaxInputTokens",
  "piWindowTokens",
  "piThinking",
  "piGate",
  "piMode",
  "piTriageThreshold",
  "fioTaskTimeoutMs",
  "out",
  "laya",
  "pi",
  "customDetectors",
] as const satisfies readonly (keyof ScanFileConfig)[];

const warnIgnored = (ignored: readonly string[], io: Io): void => {
  const isRemoved = (key: string): boolean =>
    (REMOVED_KEYS as readonly string[]).includes(key);
  const quote = (keys: readonly string[]): string =>
    keys.map((key) => `"${key}"`).join(", ");
  const removed = ignored.filter(isRemoved);
  const trusted = ignored.filter((key) => !isRemoved(key));
  if (trusted.length > 0) {
    io.err(
      `config warning: ignoring ${quote(trusted)} from the repository's own ` +
        `${CONFIG_FILE_NAME} — repo-local config is untrusted; pass an ` +
        `explicit --config file to enable them\n`,
    );
  }
  if (removed.length > 0) {
    io.err(
      `config warning: ignoring ${quote(removed)} from the repository's own ` +
        `${CONFIG_FILE_NAME} — removed (ADR 0009); an explicit --config ` +
        `with these keys fails with exit code 2\n`,
    );
  }
};

/** Reduces a repo-local config to its trusted subset and warns about the
 * ignored keys; a config reached via explicit `--config` is operator
 * intent and stays whole. */
export const untrustedFileConfig = (
  args: ScanArgs,
  file: ScanFileConfig | undefined,
  io: Io,
): ScanFileConfig | undefined => {
  if (file === undefined || args.configPath !== undefined) {
    return file;
  }
  const ignored: string[] = REPO_LOCAL_STRIPPED_KEYS.filter(
    (key) => file[key] !== undefined,
  );
  // The provider fields live in the `pi` section of the file.
  if (file.piProvider !== undefined && !ignored.includes("pi")) {
    ignored.push("pi");
  }
  if (file.cache?.dir !== undefined) {
    ignored.push("cache.dir");
  }
  // Rebuild through the allowlist unconditionally: a denylist alone would
  // let a future privileged key slip through the `ignored.length === 0`
  // shortcut and reach the scan as-is.
  if (ignored.length > 0) warnIgnored(ignored, io);
  return {
    ...(file.schemaVersion === undefined
      ? {}
      : { schemaVersion: file.schemaVersion }),
    ...(file.concurrency === undefined
      ? {}
      : { concurrency: file.concurrency }),
    ...(file.cache?.enabled === undefined
      ? {}
      : { cache: { enabled: file.cache.enabled } }),
  };
};

const removedConfigKey = (
  args: ScanArgs,
  file: ScanFileConfig | undefined,
): string | undefined =>
  args.configPath === undefined
    ? undefined
    : REMOVED_KEYS.find((key) => file?.[key] !== undefined);

type MergedScanConfig =
  { readonly exitCode: number } | { readonly config: ResolvedScanConfig };

/** `CODE_SCANNER_PI_GATE_URL` — the middle tier of the gate address
 * (flag > env > trusted config). An explicit opt-out suppresses it so
 * the merge never sees an address at all. */
export const gateEnvUrl = (
  flags: ScanArgs["flags"],
  file: ScanFileConfig | undefined,
  env: Readonly<Record<string, string | undefined>>,
): string | undefined => {
  if (flags.noPiGate === true || file?.piGate === false) return undefined;
  const raw = env.CODE_SCANNER_PI_GATE_URL?.trim();
  return raw === undefined || raw === "" ? undefined : raw;
};

/** Flags > file > defaults merge plus the stream-name check; an exitCode
 * result is the already-reported exit code. oss workers follow the host
 * (spec scan-orchestration: min(cores-1,4)) — the detector's own
 * defaultWorkerCount is the source of truth. */
export const mergeScanConfig = (
  args: ScanArgs,
  file: ScanFileConfig | undefined,
  io: Io,
  envUrl: string | undefined,
): MergedScanConfig => {
  const removed = removedConfigKey(args, file);
  if (removed !== undefined) {
    return {
      exitCode: configError(io, `"${removed}" was removed (ADR 0009)`),
    };
  }
  const machineDefaults = {
    ...SCAN_DEFAULTS,
    concurrency: {
      ...SCAN_DEFAULTS.concurrency,
      oss: defaultWorkerCount(),
    },
  };
  // The env address sits between the flag and the file — injected into
  // the flag slot only when no flag address exists.
  const flags =
    envUrl === undefined || args.flags.piGateUrl !== undefined
      ? args.flags
      : { ...args.flags, piGateUrl: envUrl };
  const config = resolveScanConfig(flags, file, machineDefaults);
  if (config.streams.includes(REMOVED_STREAM_ID)) {
    return { exitCode: configError(io, REMOVED_STREAM_MESSAGE) };
  }
  const unknown = unknownStreamNames(config.streams, config.customDetectors);
  if (unknown.length === 0) {
    return { config };
  }
  const quoted = unknown.map((s) => `"${s}"`).join(", ");
  return {
    exitCode: configError(
      io,
      `${UNKNOWN_STREAMS_MESSAGE} ${quoted} — streams accepts built-ins plus customDetectors ids`,
    ),
  };
};
