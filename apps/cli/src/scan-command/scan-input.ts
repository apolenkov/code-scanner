// Scan input resolution (spec cli-contract-config): config file → merge →
// validation → domains/roster loading. A `number` result means the
// error was already reported to io and is the process exit code.

import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import type { CustomDetectorSpec, ResolvedScanConfig, ScanFileConfig } from "@codescan/core";
import {
  CONFIG_FILE_NAME,
  INTERNAL_DOMAIN_SEED,
  internalDomainsFromEnv,
  readConfigFile,
} from "@codescan/core";
import { PI_DOMAIN_HINT_MAX_DOMAINS, selectPiDomains } from "@codescan/detectors";
import { defaultHistoryPath } from "@codescan/history";

import type { ScanArgs } from "../args/args.js";
import { EXIT_ERROR } from "../exit-code/exit-codes.js";
import type { Io } from "../process/io.js";
import { mergeScanConfig, untrustedFileConfig } from "./scan-input-merge.js";

export { UNKNOWN_STREAMS_MESSAGE } from "./scan-input-merge.js";

export interface ResolvedInput {
  readonly config: ResolvedScanConfig;
  readonly customSpecs: readonly CustomDetectorSpec[];
  readonly targetDir: string;
  /** Directory of the `--config` file: cwd of custom command detectors and
   * their preflight probe. Without --config it is the parent of the launch
   * dir and unused (customDetectors and cache.dir are stripped). */
  readonly configDir: string;
  readonly internalDomains: readonly string[];
  readonly roster: readonly string[];
  /** One-time run-input warnings (Pi domain hint) — emitted once per run,
   * never repeated. */
  readonly inputNotices: readonly string[];
  /** Where the Pi pins came from, when there are any (preflight prints it,
   * never the values). */
  readonly piPinSource?: "endpoint" | "config";
  /** Set when the pins were taken from the endpoint: asks it again after the
   * run and says whether it is still the same deployment (ADR 0023). */
  readonly piPinGuard?: () => Promise<PinCheck>;
}

/** The end-of-run pin check: the same deployment, another one, or no
 * answer — the latter carries the probe's fixed reason (never a value), so
 * the operator can tell a network failure from a load-balanced endpoint. */
export type PinCheck = "same" | "changed" | { readonly unconfirmed: string };

const resolveConfigPath = (args: ScanArgs, targetDir: string): string =>
  args.configPath === undefined ? resolve(targetDir, CONFIG_FILE_NAME) : resolve(args.configPath);

/** Resolve only operator-selected file paths; CLI flags keep their launch-relative meaning. */
const configPaths = (file: ScanFileConfig, configDir: string): ScanFileConfig => ({
  ...file,
  ...(file.domainsFile === undefined ? {} : { domainsFile: resolve(configDir, file.domainsFile) }),
  ...(file.namesFile === undefined ? {} : { namesFile: resolve(configDir, file.namesFile) }),
  ...(file.out === undefined ? {} : { out: resolve(configDir, file.out) }),
});

const resolveConfigPaths = (
  file: ScanFileConfig | undefined,
  configPath: string | undefined,
  configDir: string,
): ScanFileConfig | undefined =>
  file !== undefined && configPath !== undefined ? configPaths(file, configDir) : file;

const readLines = async (path: string): Promise<readonly string[]> =>
  (await readFile(path, "utf8"))
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** A `cache.dir` pinned by a trusted `--config` resolves against that
 * file's directory; the built-in default lives under the central data
 * dir (next to history.db), so a scanned worktree can never plant
 * poisoned cache entries or a symlink redirect into the corpus path. */
const resolveCacheDir = (
  configDir: string,
  trusted: ScanFileConfig | undefined,
  context: { readonly io: Io; readonly deps?: ResolveInputDeps | undefined },
): string => {
  if (trusted?.cache?.dir === undefined) {
    const root =
      context.deps?.dataDir ??
      dirname(context.io.env.CODESCAN_HISTORY_PATH ?? defaultHistoryPath());
    return join(root, "cache");
  }
  return resolve(configDir, trusted.cache.dir);
};

export interface ResolveInputDeps {
  /** Central data dir override (UI passes its historyPath's dir so
   * isolated stores get isolated caches). Defaults to the history
   * location from env or `~/.code-scanner`. */
  readonly dataDir?: string;
  /** @testOnly Trusted-config seam — supplied verbatim instead of the
   * file read + trust strip to inject a pinned deployment in tests. */
  readonly trustedConfig?: ScanFileConfig;
}

const configErrorDetail = (error: unknown): string => {
  if (
    error instanceof Error &&
    error.name === "ConfigFileError" &&
    "key" in error &&
    typeof error.key === "string"
  ) {
    return `${error.key} ${error.message}`;
  }
  return String(error);
};

/** Reads the config file; an absent auto-discovered file yields undefined
 * (defaults apply — spec cli-contract-config), while an explicitly named file must
 * exist. Any other failure reports to io and yields `ok: false` so the caller
 * can distinguish "absent" from "unreadable". */
const readScanConfigFile = async (
  args: ScanArgs,
  targetDir: string,
  io: Io,
): Promise<{
  readonly file: ScanFileConfig | undefined;
  readonly ok: boolean;
}> => {
  const path = resolveConfigPath(args, targetDir);
  try {
    const file = await readConfigFile(path);
    // An auto-discovered file may be absent (defaults apply), but a path the
    // user named explicitly must exist (spec cli-contract-config).
    if (file === undefined && args.configPath !== undefined) {
      io.err(`config error: config file not found: ${path}\n`);
      return { file: undefined, ok: false };
    }
    return { file, ok: true };
  } catch (error) {
    io.err(`config error: ${configErrorDetail(error)}\n`);
    return { file: undefined, ok: false };
  }
};

/** Seed + --domains-file + env domains, deduplicated in order. */
const loadInternalDomains = async (
  config: ResolvedScanConfig,
  env: NodeJS.ProcessEnv,
): Promise<readonly string[]> => {
  const domainsFileEntries =
    config.domainsFile === undefined ? [] : await readLines(config.domainsFile);
  return [
    ...new Set([...INTERNAL_DOMAIN_SEED, ...domainsFileEntries, ...internalDomainsFromEnv(env)]),
  ];
};

const invalidDomainNotice = (count: number): string =>
  count === 1
    ? "warning: 1 internal-domain value is not a domain name and was not sent to Pi"
    : `warning: ${String(count)} internal-domain values are not domain names and were not sent to Pi`;

const excessDomainNotice = (count: number): string =>
  count === 1
    ? `warning: 1 internal domain exceeds the limit of ${String(PI_DOMAIN_HINT_MAX_DOMAINS)} and was not sent to Pi`
    : `warning: ${String(count)} internal domains exceed the limit of ${String(PI_DOMAIN_HINT_MAX_DOMAINS)} and were not sent to Pi`;

/** Counts only — the dropped values are untrusted text and stay out of
 * stderr. Silent unless the pi stream runs and something was cut. */
const piDomainNotices = (
  streams: readonly string[],
  domains: readonly string[],
): readonly string[] => {
  if (!streams.includes("pi")) return [];
  const { invalid, truncated } = selectPiDomains(domains);
  return [
    ...(invalid === 0 ? [] : [invalidDomainNotice(invalid)]),
    ...(truncated === 0 ? [] : [excessDomainNotice(truncated)]),
  ];
};

interface FinishInputArgs {
  readonly targetDir: string;
  readonly configDir: string;
  readonly trusted: ScanFileConfig | undefined;
  readonly merged: ResolvedScanConfig;
  readonly io: Io;
  readonly deps?: ResolveInputDeps | undefined;
}

const finishInput = async ({
  targetDir,
  configDir,
  trusted,
  merged,
  io,
  deps,
}: FinishInputArgs): Promise<ResolvedInput> => {
  const config = {
    ...merged,
    cacheDir: resolveCacheDir(configDir, trusted, {
      io,
      ...(deps === undefined ? {} : { deps }),
    }),
  };
  const internalDomains = await loadInternalDomains(config, io.env);
  const roster = config.namesFile === undefined ? [] : await readLines(config.namesFile);
  return {
    config,
    customSpecs: config.customDetectors,
    targetDir,
    configDir,
    internalDomains,
    roster,
    inputNotices: piDomainNotices(config.streams, internalDomains),
  };
};

/** Reads + validates + merges the config; a number result means the
 * error was already reported and is the process exit code. */
export const resolveInput = async (
  args: ScanArgs,
  io: Io,
  deps?: ResolveInputDeps,
): Promise<ResolvedInput | number> => {
  const targetDir = resolve(args.target);
  const { file, ok } = await readScanConfigFile(args, targetDir, io);
  if (!ok) {
    return EXIT_ERROR;
  }
  // Without --config customDetectors and cache.dir are stripped, so this
  // fallback (the launch dir's parent) is never used as a command cwd.
  const configDir = dirname(resolve(args.configPath ?? "."));
  const trusted = deps?.trustedConfig ?? untrustedFileConfig(args, file, io);
  const fileWithPaths = resolveConfigPaths(trusted, args.configPath, configDir);
  const merged = mergeScanConfig(args, fileWithPaths, io);
  return "exitCode" in merged
    ? merged.exitCode
    : finishInput({
        targetDir,
        configDir,
        trusted,
        merged: merged.config,
        io,
        ...(deps === undefined ? {} : { deps }),
      });
};
